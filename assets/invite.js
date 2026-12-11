/* 活動邀請（invite.html?code={code}；/invite/{code} 由 404.html 導向）
 * 資料：event_invites/{code}（建立者寫入的公開快照：標題、日期時間、地點、邀請人）、
 *       event_invites/{code}/responses/{uid}（訪客回覆：name、status、updatedAt）
 * 訪客以 Firebase 匿名登入取得 uid，只能讀寫自己那份回覆（見 infra/firebase/firestore.rules）。
 * 本機驗收：http://127.0.0.1:8765/invite.html?code=xxx&emu=1 會改連 demo-secalender 的 Auth／Firestore emulator。 */
(function(){
  'use strict';
  var app=document.getElementById('app'), head=document.getElementById('head');
  var NAME_KEY='secalender.invite.name';
  var STORE='https://apps.apple.com/tw/app/secalender/id6743923504';
  var LABEL={going:'參加',maybe:'可能',declined:'不參加'};

  function esc(s){var d=document.createElement('div');d.textContent=s==null?'':s;return d.innerHTML}
  function say(msg){if(window.toast)window.toast(msg)}
  function fail(msg){
    head.innerHTML='';
    app.innerHTML='<div class="state">'+esc(msg)+'</div>'+
      '<div class="actions"><a class="btn quiet" href="'+STORE+'">取得 Secalender</a><a class="btn quiet" href="/">前往官網</a></div>';
  }

  if(typeof firebase==='undefined'){fail('連線失敗，請檢查網路後重新整理。');return}
  var params=new URLSearchParams(location.search);
  var code=params.get('code');
  if(!code||!/^[A-Za-z0-9_-]{4,64}$/.test(code)){fail('連結無效：缺少邀請碼');return}
  var deep='secalender://invite/'+encodeURIComponent(code);

  var isLocal=/^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  var useEmu=isLocal&&params.get('emu')==='1';
  var cfg=window.FB_CONFIG;
  if(useEmu){cfg=Object.assign({},cfg,{projectId:'demo-secalender'})}
  firebase.initializeApp(cfg);
  var db=firebase.firestore(), auth=firebase.auth();
  if(useEmu){
    db.useEmulator('127.0.0.1',8080);
    auth.useEmulator('http://127.0.0.1:9099');
  }

  var inWeChat=/MicroMessenger|QQ\/|QQBrowser.*MQQBrowser|Weibo/i.test(navigator.userAgent||'');
  var browserTz=(Intl.DateTimeFormat().resolvedOptions().timeZone)||'';
  var invite=null, me=null, mine=null, saving=false, unsubInvite=null, unsubMine=null;
  var ref=db.collection('event_invites').doc(code);

  // 邀請文件只允許登入者讀取 → 先匿名登入再訂閱
  auth.onAuthStateChanged(function(u){
    if(!u){
      auth.signInAnonymously().catch(function(e){console.error(e);fail('無法建立連線，請稍後再試')});
      return;
    }
    me=u;
    if(unsubInvite)unsubInvite();
    if(unsubMine)unsubMine();
    unsubInvite=ref.onSnapshot(function(doc){
      if(!doc.exists){fail('找不到這個邀請，連結可能已失效');return}
      invite=doc.data();render();
    },function(e){console.error(e);fail('載入失敗，請稍後再試')});
    unsubMine=ref.collection('responses').doc(u.uid).onSnapshot(function(doc){
      mine=doc.exists?doc.data():null;render();
    },function(e){console.error(e)});
  });

  // 活動時間是建立者行事曆上的「當地時間」字串（yyyy-MM-dd、HH:mm[:ss]），不做時區換算
  function parseDay(s){
    var m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s||'');
    return m?new Date(+m[1],+m[2]-1,+m[3]):null;
  }
  function hm(s){var m=/^(\d{1,2}):(\d{2})/.exec(s||'');return m?(('0'+m[1]).slice(-2)+':'+m[2]):''}
  function dayText(d){return d.toLocaleDateString('zh-TW',{year:'numeric',month:'long',day:'numeric',weekday:'short'})}
  function withTime(day,t){
    var m=/^(\d{1,2}):(\d{2})/.exec(t||'');if(!day||!m)return null;
    return new Date(day.getFullYear(),day.getMonth(),day.getDate(),+m[1],+m[2]);
  }
  function toDate(v){return v&&v.toDate?v.toDate():(v?new Date(v):null)}

  function when(){
    var d1=parseDay(invite.date), d2=parseDay(invite.endDate)||d1;
    if(!d1)return null;
    var multi=d2&&d2.getTime()!==d1.getTime();
    var main=dayText(d1)+(multi?' – '+dayText(d2):'');
    var sub='';
    if(invite.isAllDay){sub='整日'}
    else{
      var a=hm(invite.startTime), b=hm(invite.endTime);
      sub=a+(b&&b!==a?' – '+b:'');
    }
    var tzNote=invite.timeZone&&invite.timeZone!==browserTz?'（'+invite.timeZone+' 時間）':'';
    return {main:main,sub:(sub+' '+tzNote).trim(),start:withTime(d1,invite.startTime),end:withTime(d2,invite.endTime)};
  }

  function render(){
    if(!invite)return;
    var exp=toDate(invite.expiresAt);
    var off=invite.isActive!==true||(exp&&exp<new Date());
    var title=invite.eventTitle||'活動邀請';
    var w=when();
    document.title=title+' · Secalender';

    head.innerHTML=
      '<div class="badge'+(off?' off':'')+'">'+(off?'邀請已失效':'活動邀請')+'</div>'+
      '<h1 class="display" style="font-size:2rem">'+esc(title)+'</h1>'+
      (invite.creatorName?'<p class="by">'+esc(invite.creatorName)+' 邀請你</p>':'');

    var html='<div class="wx'+(inWeChat?' on':'')+'">在微信內可以直接回覆；要開啟 App 請點右上角 ··· → 在瀏覽器中開啟。</div>';
    if(w||invite.location){
      html+='<div class="facts">';
      if(w)html+='<div class="fact"><span class="ic">🗓</span><div><b>'+esc(w.main)+'</b>'+(w.sub?'<small>'+esc(w.sub)+'</small>':'')+'</div></div>';
      if(invite.location)html+='<div class="fact"><span class="ic">📍</span><div><b>'+esc(invite.location)+'</b></div></div>';
      html+='</div>';
    }

    if(off){
      html+='<div class="state">這個邀請連結已失效或過期，請向邀請人索取新的連結。</div>';
    }else{
      var prev=document.getElementById('guestName');
      var name=prev?prev.value:((mine&&mine.name)||localStorage.getItem(NAME_KEY)||'');
      html+='<div class="namebox"><input id="guestName" maxlength="40" placeholder="你的名字（邀請人會看到）" value="'+esc(name)+'"></div>'+
        '<div class="rsvp">'+['going','maybe','declined'].map(function(s){
          return '<button type="button" data-s="'+s+'"'+(mine&&mine.status===s?' class="on"':'')+(saving||!me?' disabled':'')+'>'+LABEL[s]+'</button>';
        }).join('')+'</div>'+
        (mine?'<p class="mine">你已回覆「'+LABEL[mine.status]+'」，隨時可以更改。</p>'
             :'<p class="mine">選一個回覆，邀請人就會收到。</p>')+
        '<p class="hint">不用安裝 App 就能回覆；同一個瀏覽器回來可以修改。</p>';
    }

    var canIcs=!off&&mine&&mine.status==='going'&&w&&w.start&&!invite.isAllDay&&
      (!invite.timeZone||invite.timeZone===browserTz)&&window.ICS;
    html+='<div class="actions">'+
      (canIcs?'<button class="btn" id="btnIcs" type="button">加入行事曆</button>':'')+
      (off?'':'<a class="btn quiet" id="btnOpen" href="'+deep+'">在 Secalender App 開啟</a>')+
      '<a class="btn quiet" href="'+STORE+'">取得 Secalender</a></div>';

    app.innerHTML=html;

    Array.prototype.forEach.call(app.querySelectorAll('.rsvp button'),function(b){
      b.addEventListener('click',function(){submit(b.getAttribute('data-s'))});
    });
    var ics=document.getElementById('btnIcs');
    if(ics)ics.addEventListener('click',function(){
      window.ICS.downloadEvents(title,[{start:w.start,end:w.end&&w.end>w.start?w.end:null,title:title,
        loc:invite.location||'',note:'來自 Secalender 活動邀請'}],'secalender-invite.ics');
      say('已下載，開啟檔案即可加入行事曆');
    });
    var open=document.getElementById('btnOpen');
    if(open&&inWeChat)open.addEventListener('click',function(e){e.preventDefault();say('請點右上角 ··· → 在瀏覽器中開啟')});
  }

  function submit(status){
    if(!me){say('正在建立連線，請稍候再試');return}
    var input=document.getElementById('guestName');
    var name=((input&&input.value)||'').trim();
    if(!name){say('請先填你的名字');if(input)input.focus();return}
    if(name.length>40)name=name.slice(0,40);
    saving=true;render();
    ref.collection('responses').doc(me.uid).set({
      name:name, status:status, updatedAt:firebase.firestore.FieldValue.serverTimestamp()
    }).then(function(){
      localStorage.setItem(NAME_KEY,name);
      saving=false;
      say('已回覆：'+LABEL[status]);
      if(typeof gtag==='function')gtag('event','invite_reply',{status:status});
      render();
    }).catch(function(e){
      console.error(e);saving=false;render();
      say('送出失敗，邀請可能已失效，請稍後再試');
    });
  }
})();
