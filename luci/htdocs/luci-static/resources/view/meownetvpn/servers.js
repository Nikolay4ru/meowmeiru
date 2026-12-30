'use strict';
'require view';
'require form';
'require uci';
'require ui';
'require meownetvpn.lib as lib';

return lib.page({
  load: function(){ return this.loadBase(); },

  render: function(){
    var self=this, m, s, o;
    var active=function(){ return uci.get('meownetvpn','settings','active_server'); };
    var out=E('div',{'class':'mk-out'}), utState=E('div',{'class':'mk-hint'},[self.utText()]);

    // the active server changed on the router: re-read it and repaint in place
    var reread=function(){
      uci.unload('meownetvpn');
      return self.loadBase().then(function(){ utState.textContent=self.utText(); return m.render(); })
        .then(function(){ return self.refreshStatus(); });
    };
    var pick=function(sid, name){
      return self.confirmBox(_('Перейти на «%s»?').format(name),
        _('Внешний IP сменится: игры и звонки через основной туннель оборвутся. Группы со своим сервером это не затронет.'), _('Перейти'))
        .then(function(yes){
          if(!yes) return;
          out.style.display='none';
          return self.run(['server','use',sid]).then(function(r){ return r.code ? r : self.run(['reload']); })
            .then(function(r){
              if(r.code){ out.style.display='block'; out.textContent=r.out; }
              return reread(); });
        });
    };

    m=new form.Map('meownetvpn');

    // ---- one table: what each server is, how fast it really is, one click to switch
    s=m.section(form.GridSection,'server',_('Серверы'),
      _('Через активный сервер идёт весь трафик туннеля, кроме групп со своим сервером. «Через сервер» — время запроса в интернет по всему пути, «До входа» — пинг до первого узла; у серверов с общим входом он одинаковый.'));
    s.addremove=true; s.anonymous=true; s.sortable=false; s.nodescriptions=true;
    s.addbtntitle=_('Добавить вручную');
    s.modaltitle=function(sid){ return self.shortName(uci.get('meownetvpn',sid,'label'))||_('Новый сервер'); };
    o=s.option(form.Value,'label',_('Название'));
    o.textvalue=function(sid){
      var n=self.labelNode(uci.get('meownetvpn',sid,'label')||sid);
      if(sid===active()) n.insertBefore(E('span',{'class':'label success',style:'margin:0 0 0 6px'},[_('активный')]), n.childNodes[1]||null);
      return n;
    };
    o=s.option(form.Value,'address',_('Адрес')); o.datatype='host';
    o.textvalue=function(sid){
      var a=uci.get('meownetvpn',sid,'address')||'—', p=uci.get('meownetvpn',sid,'port');
      return E('span',{style:'word-break:break-word'},[a+(p?':'+p:'')]);
    };
    o=s.option(form.Value,'port',_('Порт')); o.datatype='port'; o.modalonly=true;
    o=s.option(form.DummyValue,'_rt',_('Через сервер')); o.modalonly=false;
    o.textvalue=function(sid){ return self.latCell(sid,'rt'); };
    o=s.option(form.DummyValue,'_ping',_('До входа')); o.modalonly=false;
    o.textvalue=function(sid){ return self.latCell(sid,'net'); };
    o=s.option(form.Value,'uuid',_('UUID')); o.modalonly=true;
    o=s.option(form.ListValue,'network',_('Транспорт'));
    o.value('xhttp','XHTTP'); o.value('ws','WebSocket'); o.value('grpc','gRPC');
    o.value('httpupgrade','HTTPUpgrade'); o.value('tcp','TCP');
    o.default='xhttp'; o.modalonly=true;
    o=s.option(form.ListValue,'security',_('Шифрование'));
    o.value('tls','TLS'); o.value('none',_('нет'));
    o.default='tls'; o.modalonly=true;
    o=s.option(form.Value,'sni',_('SNI'));
    o.placeholder=_('по умолчанию — адрес сервера'); o.modalonly=true;
    o=s.option(form.Value,'path',_('Путь')); o.placeholder='/'; o.modalonly=true;
    o=s.option(form.Value,'host',_('Заголовок Host'));
    o.placeholder=_('по умолчанию — SNI'); o.modalonly=true;
    o=s.option(form.ListValue,'xmode',_('Режим XHTTP'));
    o.value('auto','auto'); o.value('packet-up','packet-up');
    o.value('stream-up','stream-up'); o.value('stream-one','stream-one');
    o.default='auto'; o.modalonly=true; o.depends('network','xhttp');
    o=s.option(form.ListValue,'fingerprint',_('Отпечаток TLS'));
    ['chrome','firefox','safari','ios','android','edge','random'].forEach(function(f){ o.value(f,f); });
    o.default='chrome'; o.modalonly=true; o.depends('security','tls');
    o=s.option(form.Value,'alpn',_('ALPN'));
    o.placeholder='h2,http/1.1'; o.modalonly=true; o.depends('security','tls');
    o=s.option(form.Value,'flow',_('Flow'));
    o.placeholder=_('пусто для XHTTP'); o.modalonly=true;
    // Handed out by the panel as a JSON blob (xPaddingBytes and the like) and
    // passed to Xray verbatim; a malformed object is silently dropped by the
    // config writer rather than breaking the tunnel.
    o=s.option(form.Value,'extra',_('Доп. параметры транспорта'));
    o.placeholder='{"xPaddingBytes":"100-1000"}'; o.modalonly=true;

    s.renderRowActions=function(sid){
      var td=this.super('renderRowActions',[sid,_('Изменить')]);
      // the row's main action is switching, not editing
      var ed=td.querySelector('.cbi-button-edit'); if(ed) ed.className='btn cbi-button cbi-button-neutral';
      if(sid!==active()) td.lastElementChild.insertBefore(E('button',{'class':'btn cbi-button cbi-button-action',
        title:_('Сделать этот сервер активным'),
        click:ui.createHandlerFn(self,function(){ return pick(sid, self.shortName(uci.get('meownetvpn',sid,'label'))||sid); })
      },[_('Выбрать')]), td.lastElementChild.firstChild);
      return td;
    };

    // The measuring buttons belong to the table, so they are part of the section and
    // survive every re-render of the form. A subscription's servers are the usual
    // way in; adding by hand stays as the stock button below the table.
    var tools=E('div',{},[
      E('div',{'class':'mk-act',style:'margin:0 0 9px'},[
        // the real path, one server at a time, with progress
        self.mkBtn('urltest','cbi-button-action important',_('Проверить серверы'), function(){
          return self.run(['urltest','start']).then(function(){ return self.pollUrltest(utState); });
        }),
        self.mkBtn('bestsrv','cbi-button-action',_('Выбрать самый быстрый'), function(){
          return self.confirmBox(_('Выбрать самый быстрый сервер?'),
            _('Модуль проверит серверы и перейдёт на лучший. Если он сменится, сменится и внешний IP: игры и звонки оборвутся.'), _('Выбрать'))
            .then(function(yes){ return yes ? self.exec(['best-server']).then(function(t){ return reread().then(function(){ return t; }); }) : null; });
        }, out),
        self.mkBtn('pingall','cbi-button-neutral',_('Пинг до входа'), function(){
          return self.exec(['pingall']).then(function(){ return self.loadBase(); })
            .then(function(){ self.paintLatency(); return null; });
        })
      ]),
      utState, out
    ]);
    s.renderContents=function(){
      var el=this.super('renderContents',Array.prototype.slice.call(arguments));
      el.insertBefore(tools, el.querySelector('.table')||null);
      return el;
    };

    // ---- subscription
    s=m.section(form.NamedSection,'settings','meownetvpn',_('Подписка'));
    s.anonymous=true; s.addremove=false;
    var sub=s.option(form.Value,'sub_url',_('Ссылка на подписку'),
      _('Clash YAML или список vless:// (можно в base64).'));
    sub.optional=true; sub.placeholder='https://…/sub/…';
    var subOut=E('div',{'class':'mk-out'});
    var subRow=E('div',{},[
      self.mkBtn('subimport','cbi-button-action',_('Загрузить серверы'), function(){
        var url=String(sub.formvalue('settings')||'').trim();
        if(!url) return Promise.resolve(_('Укажите ссылку на подписку.'));
        // Import rewrites the server list: whatever the subscription no longer
        // offers is deleted together with its credentials, and the config is
        // backed up nowhere — so this never happens on one click.
        var n=(uci.sections('meownetvpn','server')||[]).length;
        return self.confirmBox(_('Загрузить серверы из подписки?'),
          _('Список серверов заменится содержимым подписки (сейчас серверов: %d). Серверы, которых в ней нет, будут удалены.').format(n), _('Загрузить'))
          .then(function(yes){
            if(!yes) return null;
            return self.run(['sub',url]).then(function(r){
              // `sub` validates the download AND the parse before it touches uci,
              // so a non-zero code means the config was not modified
              if(r.code) return r.out+'\n'+_('Не получилось — серверы не изменены.');
              return self.run(['reload']).then(function(rr){
                if(rr.code)
                  return r.out+'\n'+rr.out+'\n'+_('Серверы загружены, но применить их не удалось. Причина — в выводе выше.');
                setTimeout(function(){ location.reload(); }, 1500);
                return r.out+'\n'+_('Готово, обновляю страницу…');
              });
            });
          });
      }, subOut),
      subOut
    ]);
    o=s.option(form.DummyValue,'_import',' ');
    o.renderWidget=function(){ return subRow; };
    o=s.option(form.Flag,'sub_auto',_('Обновлять каждый день'),
      _('Раз в сутки скачивать подписку заново: появятся новые серверы и обновятся адреса.'));
    // only offer the switch once there is something to refresh; retain keeps an
    // already-enabled flag when this page is saved with no URL yet — without it
    // the first save would silently drop sub_auto='1'
    o.depends('sub_url', /.+/); o.retain=true;

    // ---- who may change the server
    s=m.section(form.NamedSection,'settings','meownetvpn',_('Смена сервера'),
      _('Когда модуль может сам перейти на другой сервер. При переходе меняется внешний IP, и игра разрывает сессию.'));
    s.anonymous=true; s.addremove=false;
    o=s.option(form.ListValue,'server_mode',_('Автоматический переход'),
      _('Серверы «Автоматический канал» и «Резервный канал» выбирают страну на стороне сервиса, и IP может смениться при любой настройке. Для игр выберите сервер с конкретной страной.'));
    o.widget='radio'; o.orientation='vertical';
    o.value('fixed',_('Не менять: если сервер упал, ждать его. Для игр'));
    o.value('stable',_('Только если сервер не работает: переход на сервер, который ответил'));
    o.value('fast',_('Искать быстрее: раз в час сравнивать задержку, во время игр и звонков не переходить'));
    o.rmempty=false;
    // routers without the option yet show what their old switches add up to
    o.load=function(){ return self.serverMode(); };

    return m.render().then(function(formNode){
      // a run started elsewhere (another tab, the CLI) is still in progress: follow it
      if(self.utMeta.state==='running') self.pollUrltest(utState);
      return E('div',{'class':'mk-page'},[ E('style',{},[self.CSS]), self.brandBar(), formNode ]);
    });
  }
});
