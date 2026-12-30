'use strict';
'require view';
'require poll';
'require uci';
'require meownetvpn.lib as lib';

return lib.page({
  load: function(){ return this.loadBase(); },

  render: function(){
    var self=this;

    self._scout=E('div');
    var selfcheckSection=self.panel(_('Доступность сервисов'),
      _('Внешний IP и страна каждого туннеля и открываются ли через него YouTube, Telegram и Discord.'), [
      self._scout,
      E('div',{'class':'mk-act'},[
        self.mkBtn('selfchk','cbi-button-action important',_('Проверить'), function(){ return self.runSelfcheck(); })
      ])
    ]);

    // ---- quality: ping + speed test
    var q={ srtt:E('b',{},['—']), trtt:E('b',{},['—']), down:E('b',{},['—']), up:E('b',{},['—']) };
    var kpi=function(label, node){ return E('div',{'class':'mk-kpi'},[E('span',{},[label]), node]); };
    var set=function(node, val, cls, unit){ node.className=cls||''; node.textContent=(val==null||val===''||val==='—')?'—':val+' '+unit; };
    var act=uci.get('meownetvpn','settings','active_server'), am=act&&self.pingMap[act];
    if(am && am!=='—') set(q.srtt, am, self.pingClass(am,'net'), 'мс');
    var qualSection=self.panel(_('Качество связи'),
      _('Пинг до сервера — до первого узла цепочки. Через туннель — запрос в интернет по всему пути.'), [
      E('div',{'class':'mk-kpis'},[
        kpi(_('Пинг до сервера'), q.srtt), kpi(_('Через туннель'), q.trtt),
        kpi(_('Загрузка'), q.down), kpi(_('Отдача'), q.up)
      ]),
      E('div',{'class':'mk-act'},[
        self.mkBtn('ping','cbi-button-action',_('Измерить пинг'), function(){
          return self.exec(['ping']).then(function(t){
            var p=self.parse(t);
            set(q.srtt, p.server_rtt_ms, self.pingClass(p.server_rtt_ms,'net'), 'мс');
            set(q.trtt, p.tunnel_rtt_ms, self.pingClass(p.tunnel_rtt_ms,'tun'), 'мс');
            return null;
          });
        }),
        self.mkBtn('speed','cbi-button-action',_('Тест скорости'), function(){
          q.down.textContent='…'; q.up.textContent='…';
          return self.exec(['speedtest']).then(function(t){
            var p=self.parse(t), sc=function(v){ v=parseFloat(v); return v>=20?'mk-up':(v>=5?'mk-warn':'mk-down'); };
            set(q.down, p.down_mbps, sc(p.down_mbps), 'Мбит/с'); set(q.up, p.up_mbps, sc(p.up_mbps), 'Мбит/с');
            return null;
          });
        })
      ])
    ]);

    self._clients=E('div',{},[ E('div',{'class':'mk-hint'},[_('Загружаю…')]) ]);
    var clientsSection=self.panel(_('Устройства'),
      _('Устройства локальной сети, их активные соединения и сколько из них идёт через туннель.'), [
      self._clients,
      E('div',{'class':'mk-act'},[
        self.mkBtn('cliref','cbi-button-action',_('Обновить'), function(){ return self.loadClients(); })
      ])
    ]);

    // event journal — logread is the only history the router keeps, and it is
    // wiped on reboot, so "it dropped for ten minutes this morning" was unprovable
    self._events=E('div',{'class':'mk-scroll'},[ E('div',{'class':'mk-hint'},[_('Загружаю…')]) ]);
    var eventsSection=self.panel(_('Журнал событий'),
      _('Перезапуски, срабатывания сторожа, обновления списков и ошибки.'), [
      self._events,
      E('div',{'class':'mk-act'},[
        self.mkBtn('evref','cbi-button-action',_('Обновить'), function(){ return self.evts(); })
      ])
    ]);

    var rep=E('textarea',{'class':'mk-report',readonly:'',spellcheck:'false',wrap:'off','aria-label':_('Отчёт'),style:'display:none'});
    var repState=E('span');
    var copy=E('button',{'class':'btn cbi-button cbi-button-neutral',style:'display:none',click:function(ev){
      ev.preventDefault();
      self.copyText(rep).then(function(ok){
        repState.className=ok?'mk-up':'mk-warn';
        repState.textContent=ok?_('Скопировано'):_('Браузер не дал скопировать: выделите текст и нажмите Ctrl+C');
      });
    }},[_('Скопировать')]);
    var reportSection=self.panel(_('Отчёт для поддержки'),
      _('Состояние модуля, настройки и журнал. Пароли и ссылка на подписку в отчёте скрыты.'), [
      E('div',{'class':'mk-act'},[
        self.mkBtn('report','cbi-button-action',_('Собрать отчёт'), function(){
          return self.exec(['report']).then(function(t){
            rep.value=t||''; rep.style.display=''; copy.style.display=''; repState.textContent=''; return null; });
        }), copy, repState
      ]),
      rep
    ]);

    var page=E('div',{'class':'mk-page'},[ E('style',{},[self.CSS]), self.brandBar(),
      selfcheckSection, qualSection, clientsSection, eventsSection, reportSection ]);

    // LuCI keys static resources on ITS version, not ours, so right after an
    // update a browser can still hold the previous lib.js. Never let a missing
    // helper take the whole page down — degrade to a hint instead.
    self.evts=function(){
      if(typeof self.loadEvents==='function') return self.loadEvents();
      self._events.textContent=_('Обновите страницу с очисткой кэша (Ctrl+F5 / Cmd+Shift+R) — браузер держит старую версию интерфейса.');
      return Promise.resolve();
    };
    self.loadClients(); self.refreshStatus(); self.evts();
    // clients does a full nf_conntrack pass — 30s is plenty for a dashboard
    poll.add(function(){ self.refreshStatus(); return self.loadClients(); }, 30);
    poll.add(function(){ return self.evts(); }, 60);
    return page;
  },

  handleSaveApply:null, handleSave:null, handleReset:null
});
