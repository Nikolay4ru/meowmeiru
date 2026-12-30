'use strict';
'require view';
'require form';
'require uci';
'require ui';
'require dom';
'require meownetvpn.lib as lib';

// the community lists the way people look for them
var GROUPS=[
  [_('Мессенджеры и соцсети'), ['telegram','meta','twitter','discord']],
  [_('Видео'),                 ['youtube','tiktok','hdrezka','anime']],
  [_('Google'),                ['google_ai','google_play']],
  [_('Игры'),                  ['roblox','phasmophobia']],
  [_('Заблокированные сайты'), ['russia_inside','geoblock','block','news','porn','russia_outside']],
  [_('Сети хостингов целиком'),['cloudflare','hetzner','digitalocean']]
];
var LISTS=GROUPS.reduce(function(a,g){ return a.concat(g[1]); },[]);

// Whatever lands in these lists is interpolated verbatim by update-lists.sh into
// `server=/$d/…` and `nftset=/$d/…`, and dnsmasq is restarted without a --test.
// This build is no-IDN, so one Cyrillic domain (the field's own placeholder is
// sberbank.ru!) or one over-long label from a pasted query string makes dnsmasq
// reject the whole conf-dir and takes DNS *and* DHCP down for the entire LAN.
// A pasted URL is accepted by dnsmasq but never matches anything, so the site the
// user just "routed" quietly keeps going direct. `meownetvpn route-add` already
// normalises scheme/port/path — the form was the only way in that did not.
var RX_DOMAIN=/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
function validDomain(sid, v){
  v=(v==null?'':String(v)).trim();
  if(!v) return true;
  return RX_DOMAIN.test(v.toLowerCase()) ? true
    : _('Только домен вида example.com — латиницей, без схемы, порта, пути и пробелов');
}
function toList(v){ return (Array.isArray(v)?v:String(v==null?'':v).split(/\s+/)).filter(Boolean); }

// All services at once with a tick on each: the stock multi-select showed one cut-off
// line of twenty. A list this version does not know (set over SSH, or retired) gets
// its own box, so saving the page never drops it silently.
var CheckGrid=ui.AbstractElement.extend({
  __init__: function(value, options){ this.value=toList(value); this.options=options||{}; },
  render: function(){
    var self=this, info=lib.LIST_INFO, known={};
    LISTS.forEach(function(k){ known[k]=1; });
    var rest=this.value.filter(function(k){ return !known[k]; });
    var frame=E('div',{'id':this.options.id,'class':'mk-grid'});
    GROUPS.concat(rest.length?[[_('Другие'),rest]]:[]).forEach(function(g){
      frame.appendChild(E('h5',{},[g[0]]));
      frame.appendChild(E('div',{'class':'mk-grid-in'}, g[1].map(function(k){
        var i=info[k]||[k,''];
        return E('label',{},[
          E('input',{'type':'checkbox','value':k,'checked':self.value.indexOf(k)>=0?'':null,'disabled':self.options.disabled?'':null}),
          E('span',{},[ i[0] ].concat(i[1]?[E('small',{},[i[1]])]:[])) ]);
      })));
    });
    this.node=frame;
    this.setChangeEvents(frame,'change');
    dom.bindClassInstance(frame,this);
    return frame;
  },
  // the stored order first: opening and saving the page must not look like a change
  getValue: function(){
    var on=Array.prototype.map.call(this.node.querySelectorAll('input:checked'),function(i){ return i.value; });
    var kept=this.value.filter(function(k){ return on.indexOf(k)>=0; });
    var v=kept.concat(on.filter(function(k){ return kept.indexOf(k)<0; }));
    return v.length ? v : null;   // null removes the option; an empty list would stay in the config
  },
  setValue: function(v){
    v=toList(v); this.node.querySelectorAll('input').forEach(function(i){ i.checked=v.indexOf(i.value)>=0; });
  }
});
var ServiceList=form.Value.extend({
  __name__: 'CBI.ServiceList',
  renderWidget: function(section_id, option_index, cfgvalue){
    return new CheckGrid(cfgvalue!=null?cfgvalue:this.default,
      { id:this.cbid(section_id), disabled:(this.readonly!=null)?this.readonly:this.map.readonly }).render();
  }
});

return lib.page({
  load: function(){ return this.loadBase(); },

  render: function(){
    var self=this, m, s, o;

    m=new form.Map('meownetvpn');

    s=m.section(form.NamedSection,'settings','meownetvpn',_('Сервисы через туннель'),
      _('Отмеченное идёт через активный сервер, всё остальное — напрямую. Изменение списка не рвёт текущие соединения.'));
    s.anonymous=true; s.addremove=false;
    o=s.option(ServiceList,'community_lists'); o.rmempty=true;

    s=m.section(form.NamedSection,'user','policy',_('Свои правила'),
      _('Домен действует вместе со всеми поддоменами. Исключения сильнее списков: такой сайт всегда открывается напрямую.'));
    s.anonymous=true; s.addremove=false;
    s.tab('routed',_('Через туннель'));
    s.tab('excluded',_('Напрямую'));
    o=s.taboption('routed',form.DynamicList,'domain',_('Домены')); o.placeholder='example.com';
    o.validate=validDomain;
    o=s.taboption('routed',form.DynamicList,'subnet',_('Подсети')); o.datatype='cidr4'; o.placeholder='203.0.113.0/24';
    o=s.taboption('excluded',form.DynamicList,'exclude_domain',_('Домены')); o.placeholder='sberbank.ru';
    o.validate=validDomain;
    o=s.taboption('excluded',form.DynamicList,'exclude_subnet',_('Подсети')); o.datatype='cidr4'; o.placeholder='192.168.0.0/16';

    s=m.section(form.GridSection,'group',_('Группы со своим сервером'),
      _('Например, YouTube через один сервер, а Instagram через другой. У каждой группы свой туннель.'));
    s.addremove=true; s.anonymous=true; s.nodescriptions=true;
    s.addbtntitle=_('Добавить группу');
    s.modaltitle=function(sid){ return uci.get('meownetvpn',sid,'label')||_('Новая группа'); };
    s.renderSectionPlaceholder=function(){ return E('em',{},[_('Групп нет: всё идёт через активный сервер')]); };
    o=s.option(form.Flag,'enabled',_('Включена')); o.default='1'; o.editable=true;
    s.option(form.Value,'label',_('Название'));
    o=s.option(form.DummyValue,'_srv',_('Серверы')); o.modalonly=false;
    o.textvalue=function(sid){
      var v=toList(uci.get('meownetvpn',sid,'server'));
      return E('span',{},[ v.length ? v.map(function(n){ return self.shortName(uci.get('meownetvpn',n,'label')||n); }).join(', ') : '—' ]);
    };
    o=s.option(form.MultiValue,'server',_('Серверы'),_('Если первый не отвечает, группа перейдёт на следующий.')); o.modalonly=true;
    uci.sections('meownetvpn','server').forEach(function(sv){
      o.value(sv['.name'], self.srvLabel(sv['.name'], (sv.label||sv['.name'])));
    });
    o=s.option(ServiceList,'community_lists',_('Сервисы'));
    o.textvalue=function(sid){
      var v=toList(uci.get('meownetvpn',sid,'community_lists'));
      return E('span',{},[ v.length ? v.map(function(n){ return (lib.LIST_INFO[n]||[n])[0]; }).join(', ') : '—' ]);
    };

    s=m.section(form.NamedSection,'settings','meownetvpn',_('DNS'));
    s.anonymous=true; s.addremove=false;
    o=s.option(form.Value,'routed_dns',_('DNS для сайтов из списков'),
      _('Запросы к нему идут через туннель, поэтому провайдер не может подменить ответ.'));
    o.datatype='ipaddr'; o.placeholder='8.8.8.8'; o.optional=true;

    return m.render().then(function(node){
      return E('div',{'class':'mk-page'},[ E('style',{},[self.CSS]), self.brandBar(), node ]);
    });
  }
});
