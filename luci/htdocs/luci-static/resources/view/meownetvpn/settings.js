'use strict';
'require view';
'require form';
'require uci';
'require meownetvpn.lib as lib';

return lib.page({
  load: function(){ return this.loadBase(); },

  render: function(){
    var self=this, m, s, o;

    m=new form.Map('meownetvpn','',_('Дополнительные параметры, автоматизация и обновление модуля.'));

    s=m.section(form.NamedSection,'settings','meownetvpn',_('Поведение'));
    s.anonymous=true; s.addremove=false;
    o=s.option(form.Flag,'enabled',_('Обход включён'),
      _('Главный выключатель. Выключено — туннели гасятся, правила маршрутизации снимаются, ВЕСЬ трафик идёт напрямую. Состояние переживает перезагрузку.'));
    o.rmempty=false;

    o=s.option(form.Flag,'watchdog',_('Сторож (watchdog)'),
      _('Автоперезапуск туннеля, если он перестал пропускать трафик (проверка каждые 5 мин).'));
    o=s.option(form.Flag,'killswitch',_('Блокировка утечки (kill-switch)'),
      _('Отбрасывать маршрутизируемый трафик, если туннель недоступен, вместо утечки напрямую.'));
    o=s.option(form.Flag,'dns_hijack',_('Принудительный DNS роутера'),
      _('Перенаправлять DNS клиентов на роутер, чтобы доменная маршрутизация работала для всех устройств.'));

    o=s.option(form.ListValue,'server_mode',_('Смена сервера'),
      _('Когда модуль может сам перейти на другой сервер. При переходе меняется внешний IP, и игра разрывает сессию.')+'<br>'+
      _('«Не менять» — остаётся на выбранном сервере всегда; если он упал, VPN ждёт его возвращения. Подходит для игр.')+'<br>'+
      _('«Только если не работает» — переходит, когда сервер несколько проверок подряд не пропускает трафик, и только на сервер, который ответил.')+'<br>'+
      _('«Искать быстрее» — раз в час замеряет задержку и переходит на сервер быстрее хотя бы на 30% (и на 100 мс) две проверки подряд. Во время игры или звонка ради скорости не переходит. После ручного выбора ждёт 3 часа.')+'<br>'+
      _('Серверы «Автоматически» и «Резервный канал» выбирают страну на стороне сервиса, и IP может смениться при любой настройке. Для игр выберите сервер с конкретной страной.'));
    o.value('fixed',_('Не менять'));
    o.value('stable',_('Только если не работает'));
    o.value('fast',_('Искать быстрее'));
    o.rmempty=false;
    // routers without the option yet show what their old switches add up to
    o.load=function(){ return self.serverMode(); };

    s=m.section(form.NamedSection,'settings','meownetvpn',_('Автоматизация'));
    s.anonymous=true; s.addremove=false;
    // Without sub_url the nightly `meownetvpn sub-refresh` exits on its very first
    // line — no error, no journal entry. The URL was written only by the
    // «Импортировать» button on the Servers page and there was nowhere at all to
    // see it, so the switch below sat ON doing nothing and no one could tell.
    o=s.option(form.Value,'sub_url',_('Ссылка на подписку'),
      _('Clash YAML или список vless:// (в том числе base64). Обычно заполняется кнопкой «Импортировать» на вкладке «Серверы».'));
    o.optional=true; o.placeholder='https://…/sub/…';
    o=s.option(form.Flag,'sub_auto',_('Авто-обновление подписки'),
      _('Раз в сутки заново скачивать сохранённую подписку — подтягивает новые серверы и сменившиеся IP.'));
    // only offer the switch once there is something to refresh; retain keeps an
    // already-enabled flag when this page is saved with no URL yet — without it
    // the first save would silently drop sub_auto='1' and auto-refresh would
    // stay off even after a later «Импортировать»
    o.depends('sub_url', /.+/); o.retain=true;
    o=s.option(form.Flag,'auto_update',_('Авто-обновление модуля'),
      _('Раз в неделю проверять GitHub и автоматически ставить новую версию meownetvpn.'));
    o=s.option(form.Value,'update_interval',_('Обновление списков (часы)'));
    o.datatype='uinteger'; o.placeholder='24';

    s=m.section(form.NamedSection,'settings','meownetvpn',_('Мониторинг'));
    o=s.option(form.Flag,'report',_('Отправлять состояние в консоль'),
      _('Раз в несколько минут отправлять на консоль парка сводку: модель, версия, активный выход, статус туннеля, число клиентов и трафик. Уходит НАПРЯМУЮ, минуя туннель.'));
    o=s.option(form.Value,'report_url',_('Адрес консоли'));
    o.placeholder='https://router.koleso.app/api/heartbeat'; o.depends('report','1'); o.optional=true;
    o=s.option(form.Value,'report_interval',_('Интервал (мин)'));
    o.datatype='uinteger'; o.placeholder='5'; o.depends('report','1'); o.optional=true;

    s=m.section(form.NamedSection,'settings','meownetvpn',_('Сеть'));
    s.anonymous=true; s.addremove=false;
    o=s.option(form.Value,'socks_port',_('Локальный порт SOCKS5')); o.datatype='port'; o.optional=true;
    o=s.option(form.Value,'tun_name',_('Интерфейс туннеля')); o.optional=true; o.placeholder='mtun0';

    return m.render().then(function(formNode){
      var out=E('div',{'class':'mk-out'});
      self._verEl=E('b',{},'…'); self._upd=E('span',{style:'margin-left:8px'},'');

      var versionSection=E('div',{'class':'cbi-section mk-panel'},[
        E('h3',{},_('Версия и обновление')),
        E('div',{'class':'mk-act',style:'align-items:center'},[
          E('span',{},[_('meownetvpn '), self._verEl]),
          self.mkBtn('updchk','cbi-button-action',_('Проверить обновление'), function(){
            self._upd.innerHTML=' '+_('проверяю…');
            return self.exec(['update-check']).then(function(t){
              var p=self.parse(t);
              // p.latest is whatever the remote VERSION file contained — same
              // innerHTML sink as the tunnel cards, so build the node instead
              var say=function(cls,txt){
                self._upd.innerHTML=''; self._upd.appendChild(document.createTextNode(' '));
                self._upd.appendChild(E('b',{'class':cls},[txt]));
              };
              if(p.status==='update-available') say('mk-warn',_('доступно: ')+(p.latest||''));
              else if(p.status==='up-to-date') say('mk-up',_('актуальная версия'));
              else if(p.status==='ahead') say('mk-up',_('установлена версия новее, чем на GitHub: ')+(p.latest||''));
              else say('mk-down',_('Релиз недоступен или не прошёл проверку подписи'));
              return null;
            });
          }),
          self.mkBtn('updinst','cbi-button-positive',_('Обновить сейчас'), function(){
            // the button installs whatever main holds: say so when that is not newer
            self._upd.innerHTML=' '+_('проверяю версию…');
            return self.exec(['update-check']).then(function(t){
              var p=self.parse(t), q;
              if(p.status==='update-available') q=_('Обновить до %s? В конце VPN перезапустится на несколько секунд.').format(p.latest);
              else if(p.status==='up-to-date') q=_('Уже стоит последняя версия (%s). Переустановить? VPN перезапустится на несколько секунд.').format(p.latest);
              else if(p.status==='ahead'){ self._upd.innerHTML=' '+_('Установлена версия новее стабильной — понижение отключено'); return null; }
              else { self._upd.innerHTML=' '+_('Релиз недоступен или не прошёл проверку подписи'); return null; }
              if(!confirm(q)){ self._upd.innerHTML=''; return null; }
              return self.run(['self-update','start',p.latest]).then(function(){ return self.pollSelfUpdate(self._upd, out); });
            });
          }),
          self._upd
        ]),
        out
      ]);

      var page=E('div',{'class':'mk-page'},[ E('style',{},self.CSS), self.brandBar(_('настройки')), formNode, versionSection ]);
      self.refreshStatus().then(function(s){ self._verEl.textContent='v'+((s&&s.version)||'?'); });
      return page;
    });
  }
});
