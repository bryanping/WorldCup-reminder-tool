/* 活動邀請（invite.html?code={code}；/invite/{code} 由 404.html 導向）
 * 資料：event_invites/{code}（建立者寫入的公開快照：標題、日期時間、地點、邀請人、備註 note）、
 *       event_invites/{code}/responses/{uid}（訪客回覆：name、status、updatedAt）
 * 訪客以 Firebase 匿名登入取得 uid，只能讀寫自己那份回覆（見 infra/firebase/firestore.rules）。
 * 回覆對應帳號（兩條路）：
 *  1) 認領：匿名回覆帶 claimToken；「在 App 開啟」的深鏈帶 ?g={匿名 uid}&t={token}，App 登入帳號後認領並套用成帳號的參與狀態。
 *  2) 網頁登入：已有 Secalender 帳號者可用 LOGIN_PROVIDERS 登入，回覆寫在帳號 uid（account:true），並同步 event_shares（參加／不參加）。
 *     只接受「已存在」的帳號；網頁不建立新帳號。
 * 本機驗收：http://127.0.0.1:8765/invite.html?code=xxx&emu=1 會改連 demo-secalender 的 Auth／Firestore emulator。 */
(function(){
  'use strict';
  var app=document.getElementById('app'), head=document.getElementById('head');
  var NAME_KEY='secalender.invite.name';
  var STORE='https://apps.apple.com/tw/app/secalender/id6743923504';
  var LABEL={going:'參加',maybe:'可能',declined:'不參加'};
  // 網頁登入可用的方式。Apple 需先在 Apple Developer 建 Services ID 並於 Firebase Console 的 Apple 登入設定完成，再加入 'apple'。
  var LOGIN_PROVIDERS=['google'];
  var PROVIDER_LABEL={google:'使用 Google 登入',apple:'使用 Apple 登入'};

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
  var TOKEN_KEY='secalender.invite.token.'+code;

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
  // iPadOS 桌面版 UA 是 Macintosh，但有觸控點
  var isIOS=/iPhone|iPad|iPod/i.test(navigator.userAgent||'')||(/Macintosh/i.test(navigator.userAgent||'')&&navigator.maxTouchPoints>1);

  // 內嵌瀏覽器（微信、LINE、IG、FB…）不能跑第三方登入視窗 → 不顯示登入
  var embedded=inWeChat||/Line\/|FBAN|FBAV|Instagram|DingTalk|Lark|MicroMessenger/i.test(navigator.userAgent||'');
  var signingIn=false, carry=null;

  function isAccount(){return !!(me&&!me.isAnonymous)}
  function myToken(){
    var t='';
    try{t=localStorage.getItem(TOKEN_KEY)||''}catch(e){}
    if(!/^[0-9a-f]{32}$/.test(t)){
      var a=new Uint8Array(16);(window.crypto||window.msCrypto).getRandomValues(a);
      t=Array.prototype.map.call(a,function(b){return ('0'+b.toString(16)).slice(-2)}).join('');
      try{localStorage.setItem(TOKEN_KEY,t)}catch(e){}
    }
    return t;
  }
  // 匿名訪客已回覆且尚未被認領 → 深鏈帶上認領資訊，App 登入帳號後把這筆回覆併到帳號
  function deepLink(){
    if(me&&me.isAnonymous&&mine&&mine.claimToken&&!mine.claimedBy){
      return deep+'?g='+encodeURIComponent(me.uid)+'&t='+encodeURIComponent(mine.claimToken);
    }
    return deep;
  }

  // 單一按鈕：先試著開 App；一段時間後頁面仍在前景＝沒裝 → 轉到 App Store
  // （同網域連結不會觸發通用連結，所以用自訂 scheme；微信等內嵌瀏覽器擋 scheme，只能提示改用瀏覽器開）
  var opening=false;
  function openApp(){
    if(inWeChat){say('請點右上角 ··· → 在瀏覽器中開啟');return}
    if(!isIOS){location.href=STORE;return}
    if(opening)return;
    opening=true;
    var left=false;
    function mark(){if(document.hidden)left=true}
    function gone(){left=true}
    // 只看頁面是否真的離開前景（不聽 blur：沒裝 App 時 Safari 的錯誤提示也可能讓視窗失焦，會誤判成已開啟）
    document.addEventListener('visibilitychange',mark);
    window.addEventListener('pagehide',gone);
    location.href=deepLink();
    setTimeout(function(){
      document.removeEventListener('visibilitychange',mark);
      window.removeEventListener('pagehide',gone);
      opening=false;
      if(!left&&!document.hidden){
        if(typeof gtag==='function')gtag('event','invite_open_app_fallback');
        location.href=STORE;
      }
    },2500);
  }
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
    mine=null;
    if(!u.isAnonymous&&carry){var c=carry;carry=null;adoptGuestReply(c)}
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
    // 備註（建立者分享時寫入；舊邀請沒有這個欄位）
    var note=(invite.note||'').trim();
    if(note){
      html+='<div class="facts"'+((w||invite.location)?' style="margin-top:0;border-top:0"':'')+'>'+
        '<div class="fact"><span class="ic">📝</span><div class="note">'+esc(note)+'</div></div></div>';
    }

    if(off){
      html+='<div class="state">這個邀請連結已失效或過期，請向邀請人索取新的連結。</div>';
    }else{
      var prev=document.getElementById('guestName');
      var acct=isAccount();
      var claimed=!!(mine&&mine.claimedBy);
      // 已輸入的優先；空白時依序帶入：先前的回覆 → 帳號名稱 → 這個瀏覽器上次填的名字
      var name=(prev&&prev.value)||(mine&&mine.name)||(acct&&me.displayName)||localStorage.getItem(NAME_KEY)||'';
      var locked=saving||!me||claimed||signingIn;
      html+='<div class="namebox"><input id="guestName" maxlength="40" placeholder="你的名字（邀請人會看到）" value="'+esc(name)+'"'+(claimed?' disabled':'')+'></div>'+
        '<div class="rsvp">'+['going','maybe','declined'].map(function(s){
          return '<button type="button" data-s="'+s+'"'+(mine&&mine.status===s?' class="on"':'')+(locked?' disabled':'')+'>'+LABEL[s]+'</button>';
        }).join('')+'</div>'+
        (claimed?'<p class="mine">這筆回覆已連結到你的 Secalender 帳號，之後請在 App 內修改。</p>'
          :mine?'<p class="mine">你已回覆「'+LABEL[mine.status]+'」，隨時可以更改。</p>'
               :'<p class="mine">選一個回覆，邀請人就會收到。</p>')+
        (acct?'<p class="hint">已用 Secalender 帳號登入'+(me.displayName?'（'+esc(me.displayName)+'）':'')+'，回覆會記在你的帳號。 <a href="#" id="btnOut">登出</a></p>'
             :'<p class="hint">不用安裝 App 就能回覆；同一個瀏覽器回來可以修改。</p>');
      // 已有帳號 → 登入後回覆直接記在帳號上（內嵌瀏覽器不支援登入視窗）
      if(!acct&&!claimed&&!embedded&&LOGIN_PROVIDERS.length){
        html+='<div class="acct"><span>已有 Secalender 帳號？</span>'+LOGIN_PROVIDERS.map(function(k){
          return '<button type="button" class="btn quiet sm" data-login="'+k+'"'+(signingIn?' disabled':'')+'>'+PROVIDER_LABEL[k]+'</button>';
        }).join('')+'</div>';
      }
    }

    var canIcs=!off&&mine&&mine.status==='going'&&w&&w.start&&!invite.isAllDay&&
      (!invite.timeZone||invite.timeZone===browserTz)&&window.ICS;
    html+='<div class="actions">'+
      (canIcs?'<button class="btn" id="btnIcs" type="button">加入行事曆</button>':'')+
      // 只留一顆：有裝就開 App，沒裝自動帶去 App Store；非 iOS 裝置直接給下載連結；失效的邀請只給下載
      (!off&&isIOS?'<button class="btn quiet" id="btnOpen" type="button">在 Secalender App 開啟</button>'
        :'<a class="btn quiet" href="'+STORE+'">取得 Secalender</a>')+'</div>';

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
    if(open)open.addEventListener('click',openApp);
    Array.prototype.forEach.call(app.querySelectorAll('[data-login]'),function(b){
      b.addEventListener('click',function(){signIn(b.getAttribute('data-login'))});
    });
    var out=document.getElementById('btnOut');
    if(out)out.addEventListener('click',function(e){e.preventDefault();auth.signOut()});
  }

  // 寫入自己的回覆：匿名帶 claimToken（之後可被帳號認領）；帳號標記 account 並同步參與狀態
  function writeReply(status,name){
    var data={name:name, status:status, updatedAt:firebase.firestore.FieldValue.serverTimestamp()};
    var acct=isAccount();
    if(acct)data.account=true;else data.claimToken=myToken();
    return ref.collection('responses').doc(me.uid).set(data).then(function(){
      if(acct)return syncShare(status).catch(function(e){console.warn('syncShare',e)});
    });
  }

  // 帳號回覆 → 與 App 內按「參加／不參加」相同的 event_shares 紀錄（邀請人名單直接顯示這個帳號；本人 App 同步後行程進行事曆）
  // 整趟行程（kind=trip）需由 App 加入行程組，這裡不寫
  function syncShare(status){
    if(!invite||invite.kind==='trip'||typeof invite.eventId!=='number'||!invite.creatorId||me.uid===invite.creatorId)return Promise.resolve();
    var ts=firebase.firestore.FieldValue.serverTimestamp();
    return db.collection('event_shares').where('eventId','==',invite.eventId).where('receiverId','==',me.uid).limit(1).get().then(function(q){
      var st=status==='going'?'joined':(status==='declined'?'declined':'shared');
      if(!q.empty){
        return q.docs[0].ref.update({status:st, updatedAt:ts, source:st==='joined'?'invite_web':(q.docs[0].get('source')||'invite_web')});
      }
      if(status==='maybe')return;   // 「可能」不建立參與紀錄
      return db.collection('event_shares').add({eventId:invite.eventId, receiverId:me.uid, senderId:me.uid, creatorId:invite.creatorId,
        status:st, source:'invite_web', sharedAt:ts, updatedAt:ts});
    });
  }

  // 登入帳號後：把同一個瀏覽器先前的匿名回覆認領到帳號（邀請人名單不重複），並沿用原本的選擇
  function adoptGuestReply(prev){
    var ts=firebase.firestore.FieldValue.serverTimestamp();
    var p=prev.token?ref.collection('responses').doc(prev.uid).update({claimedBy:me.uid, claimedAt:ts, claimProof:prev.token})
      .catch(function(e){console.warn('claim',e)}):Promise.resolve();
    p.then(function(){return ref.collection('responses').doc(me.uid).get()}).then(function(d){
      if(d.exists||!prev.status)return;
      return writeReply(prev.status,(me.displayName||prev.name||'').slice(0,40)||prev.name);
    }).catch(function(e){console.warn('adopt',e)});
  }

  // 用第二個 Firebase App 先完成登入：確認是「既有帳號」才切換；新帳號立刻刪除，匿名身分與原回覆不受影響
  function signIn(kind){
    if(signingIn)return;
    var provider=kind==='apple'?new firebase.auth.OAuthProvider('apple.com'):new firebase.auth.GoogleAuthProvider();
    var app2;
    try{app2=firebase.app('acct')}catch(e){app2=firebase.initializeApp(cfg,'acct')}
    var auth2=app2.auth();
    if(useEmu){try{auth2.useEmulator('http://127.0.0.1:9099')}catch(e){}}
    signingIn=true;render();
    var prev=(me&&me.isAnonymous&&mine&&!mine.claimedBy)?{uid:me.uid, token:mine.claimToken||'', status:mine.status, name:mine.name}:null;
    auth2.signInWithPopup(provider).then(function(res){
      if(res.additionalUserInfo&&res.additionalUserInfo.isNewUser){
        return res.user.delete().catch(function(){return auth2.signOut()}).then(function(){
          say('找不到這個 Secalender 帳號。請先在 App 註冊，或直接留名字回覆。');
        });
      }
      carry=prev;
      return auth.updateCurrentUser(res.user).then(function(){
        if(typeof gtag==='function')gtag('event','invite_web_login',{method:kind});
        return auth2.signOut().catch(function(){});
      });
    }).catch(function(e){
      console.error(e);carry=null;
      var c=e&&e.code||'';
      if(c==='auth/popup-closed-by-user'||c==='auth/cancelled-popup-request'||c==='auth/user-cancelled')return;
      if(c==='auth/popup-blocked')say('瀏覽器擋住了登入視窗，請允許彈出視窗後再試');
      else if(c==='auth/operation-not-allowed')say('這個登入方式尚未開放');
      else if(c==='auth/unauthorized-domain')say('登入尚未對這個網域開放');
      else say('登入失敗，請稍後再試');
    }).then(function(){signingIn=false;render()});
  }

  function submit(status){
    if(!me){say('正在建立連線，請稍候再試');return}
    var input=document.getElementById('guestName');
    var name=((input&&input.value)||'').trim();
    if(!name){say('請先填你的名字');if(input)input.focus();return}
    if(name.length>40)name=name.slice(0,40);
    if(mine&&mine.claimedBy){say('這筆回覆已連結到帳號，請在 App 內修改');return}
    saving=true;render();
    writeReply(status,name).then(function(){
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
