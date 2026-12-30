'use strict';
'require view';
'require form';
'require uci';
'require meownetvpn.lib as lib';

return lib.page({
  load: function(){ return this.loadBase(); },

  render: function(){
    var self=this, m, s, o;

    m=new form.Map('meownetvpn');

    s=m.section(form.NamedSection,'settings','meownetvpn',_('Параметры'));
    s.anonymous=true; s.addremove=false;
    s.tab('work',_('Работа'));
    s.tab('upd',_('Автообновление'));
    s.tab('mon',_('Мониторинг'));
    s.tab('net',_('Сеть'));

    o=s.taboption('work',form.Flag,'enabled',_('Модуль включён'),
      _('Если выключить, туннели остановятся и весь трафик пойдёт напрямую. Состояние сохраняется после перезагрузки.'));
    o.rmempty=false;
    o=s.taboption('work',form.Flag,'watchdog',_('Следить за туннелем'),
      _('Каждые 5 минут проверять, что туннель пропускает трафик, и перезапускать его, если нет.'));
    o=s.taboption('work',form.Flag,'killswitch',_('Не пускать напрямую'),
      _('Если туннель недоступен, блокировать сайты из списков, а не открывать их напрямую (kill-switch).'));
    o=s.taboption('work',form.Flag,'dns_hijack',_('DNS только через роутер'),
      _('Перехватывать DNS-запросы устройств: без этого правила по доменам не сработают там, где прописан свой DNS.'));

    o=s.taboption('upd',form.Flag,'auto_update',_('Обновлять модуль'),
      _('Раз в неделю проверять GitHub и ставить новую версию.'));
    o=s.taboption('upd',form.Value,'update_interval',_('Обновлять списки, часов'),
      _('Как часто скачивать списки сервисов.'));
    o.datatype='uinteger'; o.placeholder='24';

    o=s.taboption('mon',form.Flag,'report',_('Отправлять состояние в консоль'),
      _('Раз в несколько минут отправлять сводку: модель, версия, активный выход, состояние туннеля, число клиентов и трафик. Уходит напрямую, мимо туннеля.'));
    o=s.taboption('mon',form.Value,'report_url',_('Адрес консоли'));
    o.placeholder='https://router.koleso.app/api/heartbeat'; o.depends('report','1'); o.optional=true;
    o=s.taboption('mon',form.Value,'report_interval',_('Интервал, минут'));
    o.datatype='uinteger'; o.placeholder='5'; o.depends('report','1'); o.optional=true;

    o=s.taboption('net',form.Value,'socks_port',_('Порт SOCKS5')); o.datatype='port'; o.optional=true;
    o=s.taboption('net',form.Value,'tun_name',_('Интерфейс туннеля')); o.optional=true; o.placeholder='mtun0';

    return m.render().then(function(formNode){
      var out=E('div',{'class':'mk-out'});
      self._verEl=E('span',{},['…']); self._upd=E('span');
      var say=function(cls,txt){ self._upd.innerHTML=''; self._upd.appendChild(E('span',{'class':cls},[txt])); return null; };
      // p.latest is whatever the remote VERSION file contained: text nodes only
      var verdict=function(p){
        if(p.status==='update-available') return say('mk-warn',_('доступна версия ')+(p.latest||''));
        if(p.status==='up-to-date') return say('mk-up',_('установлена последняя версия'));
        if(p.status==='ahead') return say('mk-up',_('установленная версия новее, чем на GitHub: ')+(p.latest||''));
        return say('mk-down',_('релиз недоступен или не прошёл проверку подписи'));
      };

      var versionSection=self.panel(_('Версия'), null, [
        E('table',{'class':'table mk-kv'},[
          self.row(_('Установлена'), self._verEl),
          self.row(_('Обновление'), self._upd)
        ]),
        E('div',{'class':'mk-act'},[
          self.mkBtn('updchk','cbi-button-action',_('Проверить обновление'), function(){
            say('mk-dim',_('проверяю…'));
            return self.exec(['update-check']).then(function(t){ return verdict(self.parse(t)); });
          }),
          self.mkBtn('updinst','cbi-button-positive',_('Обновить'), function(){
            // the button installs whatever main holds: say so when that is not newer
            say('mk-dim',_('проверяю версию…'));
            return self.exec(['update-check']).then(function(t){
              var p=self.parse(t), fresh=(p.status==='update-available');
              verdict(p);
              if(!fresh && p.status!=='up-to-date') return null;
              return self.confirmBox(fresh ? _('Обновить до %s?').format(p.latest) : _('Переустановить версию %s?').format(p.latest),
                (fresh ? '' : _('Последняя версия уже установлена.')+' ')+_('В конце туннель перезапустится, связь прервётся на несколько секунд.'),
                fresh ? _('Обновить') : _('Переустановить'))
                .then(function(yes){
                  if(!yes) return null;
                  return self.run(['self-update','start',p.latest]).then(function(){ return self.pollSelfUpdate(self._upd, out); });
                });
            });
          })
        ]),
        out
      ]);
      say('mk-dim',_('не проверялось'));

      var page=E('div',{'class':'mk-page'},[ E('style',{},[self.CSS]), self.brandBar(), versionSection, formNode ]);
      self.refreshStatus().then(function(st){ self._verEl.textContent=(st&&st.version)||'?'; });
      return page;
    });
  }
});
