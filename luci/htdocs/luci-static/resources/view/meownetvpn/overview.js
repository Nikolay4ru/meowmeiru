'use strict';
'require view';
'require uci';
'require poll';
'require meownetvpn.lib as lib';

return lib.page({
  load: function(){ return this.loadBase(); },

  render: function(){
    var self=this;
    var out=E('div',{'class':'mk-out'});

    // ---- state: is it on, through which server, with which exit IP, how fast.
    // Repainted by the 5 s ui-status tick (lib.paintHero).
    var h=self._hero={
      state:E('div',{'class':'mk-state'}), stateTxt:E('span',{},['…']),
      server:E('span',{},['—']), addr:E('span',{},['—']), exit:E('span',{},['…']), lat:E('span',{},['—']),
      subnets:E('span',{},['—'])
    };
    h.state.appendChild(E('i')); h.state.appendChild(h.stateTxt);
    var act=uci.get('meownetvpn','settings','active_server');
    var lists=uci.get('meownetvpn','settings','community_lists')||[];
    if(!Array.isArray(lists)) lists=String(lists).split(/\s+/).filter(Boolean);
    var setLat=function(ms, note){
      h.lat.innerHTML=''; h.lat.appendChild(self.latPill(ms,'rt'));
      if(note) h.lat.appendChild(E('small',{'class':'mk-dim'},['  '+note]));
    };
    var known=act && self.utMap[act] && self.utMap[act]!=='—';
    if(known) setLat(self.utMap[act], _('по последней проверке'));

    var statePanel=E('div',{'class':'cbi-section mk-panel'},[
      E('div',{'class':'mk-hero'},[
        E('div',{'class':'mk-hero-main'},[ h.state, E('div',{'class':'mk-sub'},[ h.server ]) ]),
        E('div',{'class':'mk-act'},[
          self.mkBtn('test','cbi-button-action',_('Проверить связь'), function(){
            return self.exec(['test']).then(function(t){
              var mm=(t||'').match(/exit IP:\s*([0-9a-fA-F:.]+)/);
              if(mm) h.exit.textContent=mm[1];
              return self.exec(['ping']).then(function(p){
                var tv=self.parse(p).tunnel_rtt_ms; if(tv) setLat(tv, _('только что'));
                return t;
              });
            });
          }, out),
          self.mkBtn('restart','cbi-button-neutral',_('Перезапустить'), function(){
            return self.confirmBox(_('Перезапустить туннель?'),
              _('Соединения через туннель оборвутся на несколько секунд у всех устройств.'), _('Перезапустить'))
              .then(function(yes){ return yes ? self.exec(['restart']) : null; });
          }, out),
          self.mkBtn('start','cbi-button-positive important',_('Запустить'), function(){
            // switched off in the settings, a plain start would do nothing and say nothing
            return self.exec(uci.get('meownetvpn','settings','enabled')==='0' ? ['bypass','on'] : ['start']);
          }, out),
          self.mkBtn('stop','cbi-button-negative',_('Остановить'), function(){
            return self.confirmBox(_('Остановить туннель?'),
              _('Весь трафик пойдёт напрямую, пока вы не запустите туннель снова.'), _('Остановить'), true)
              .then(function(yes){ return yes ? self.exec(['stop']) : null; });
          }, out)
        ])
      ]),
      out,
      E('table',{'class':'table mk-kv'},[
        self.row(_('Внешний IP'), h.exit),
        self.row(_('Задержка через сервер'), h.lat),
        self.row(_('Адрес сервера'), h.addr),
        self.row(_('Идёт через туннель'), E('span',{},[ _('сервисов: ')+lists.length+_(', подсетей: '), h.subnets,
          '  ', E('a',{href:L.url('admin/services/meownetvpn/routing')},[_('настроить')]) ]))
      ])
    ]);

    // ---- quick routing changes, applied without restarting the tunnels
    var qaIn=E('input',{type:'text','class':'cbi-input-text','aria-label':_('Адрес сайта'),
      placeholder:_('example.com или ссылка целиком')});
    var qaOut=E('div',{'class':'mk-out'});
    var qa=function(cmd){
      var v=(qaIn.value||'').trim();
      if(!v){ qaIn.focus(); return Promise.resolve(_('Укажите сайт.')); }
      return self.exec([cmd,v]).then(function(t){
        qaIn.value='';
        return Promise.all([self.hlth(), self.refreshStatus()]).then(function(){ return t; });
      });
    };
    var bIn=self.mkBtn('qain','cbi-button-positive',_('Через туннель'), function(){ return qa('route-add'); }, qaOut);
    qaIn.addEventListener('keydown',function(ev){ if(ev.key==='Enter'){ ev.preventDefault(); bIn.click(); } });
    var quickPanel=self.panel(_('Сайт не открывается?'),
      _('Отправьте его через туннель или, наоборот, напрямую. Применяется сразу, соединения других устройств не рвутся.'),
      [ E('div',{'class':'mk-qa'},[
          qaIn, bIn,
          self.mkBtn('qaout','cbi-button-neutral',_('Напрямую'),  function(){ return qa('route-direct'); }, qaOut),
          self.mkBtn('qadel','cbi-button-remove',_('Убрать правило'), function(){ return qa('route-del'); }, qaOut)
        ]),
        qaOut ]);

    // ---- health checks: one line while all is well, the list when it is not
    self._checks=E('div',{'class':'mk-checks'},[ E('div',{'class':'mk-hint'},[_('Проверяю…')]) ]);
    var checksPanel=self.panel(_('Проверки'), null, [ self._checks ]);

    // ---- traffic chart + latency history of the active server
    self._svg=E('div'); self._leg=E('div',{'class':'mk-leg'});
    var trafficPanel=self.panel(_('Трафик через туннель'), null, [ self._svg, self._leg ]);
    self._pingsvg=E('div'); self._pingleg=E('div',{'class':'mk-hint'});
    var pingPanel=self.panel(_('Пинг до активного сервера'), null, [ self._pingsvg, self._pingleg ]);

    // ---- one row per tunnel (default + routing groups)
    self._tuns=E('div',{},[ E('div',{'class':'mk-hint'},[_('Загружаю…')]) ]);
    var tunnelsPanel=self.panel(_('Туннели'), null, [
      self._tuns,
      E('div',{'class':'mk-act'},[
        self.mkBtn('tunref','cbi-button-action',_('Обновить'), function(){ return self.loadTunnels(true); }),
        self.mkBtn('update','cbi-button-neutral',_('Скачать списки заново'), function(){ return self.exec(['update']); }, out)
      ])
    ]);

    var page=E('div',{'class':'mk-page'},[
      E('style',{},[self.CSS]),
      self.brandBar(),
      statePanel, checksPanel, quickPanel, trafficPanel, pingPanel, tunnelsPanel
    ]);

    self.seedTraffic();

    // see diagnostics.js: a cached lib.js must not blank the page
    self.hlth=function(){
      if(typeof self.loadHealth==='function') return self.loadHealth();
      self._checks.textContent=_('Обновите страницу с очисткой кэша (Ctrl+F5 / Cmd+Shift+R) — браузер держит старую версию интерфейса.');
      return Promise.resolve();
    };
    self.refreshStatus(); self.hlth(); self.loadTunnels(); self.drawPingChart();
    // no cached measurement for the active server: take one now (≈3 s, in the background)
    if(!known)
      self.exec(['ping']).then(function(p){ var tv=self.parse(p).tunnel_rtt_ms; if(tv) setLat(tv, _('только что')); });
    // one combined 5 s poll (ui-status carries the traffic rates too)
    poll.add(function(){
      return self.refreshStatus().then(function(s){
        if(s && s.rx_rate!=null) self.pushSample(s.rx_rate, s.tx_rate);
      });
    }, 5);
    poll.add(function(){ return self.drawPingChart(); }, 60);
    // health probes each tunnel over its SOCKS port — too heavy for the 5 s tick
    poll.add(function(){ return self.hlth(); }, 30);

    return page;
  },

  handleSaveApply:null, handleSave:null, handleReset:null
});
