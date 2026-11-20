/* 約時間投票（poll.html?id={pollId}）
 * 資料：scheduling_polls/{pollId}、scheduling_polls/{pollId}/responses/{uid}
 * 投票者以 Firebase 匿名登入取得 uid，只能寫自己那份回覆（見 infra/firebase/firestore.rules）。
 * 本機驗收：http://127.0.0.1:8765/poll.html?id=xxx&emu=1 會改連 demo-secalender 的 Auth／Firestore emulator。 */
(function(){
  'use strict';
  var app=document.getElementById('app'), head=document.getElementById('head');
  var NAME_KEY='secalender.poll.name';

  function esc(s){var d=document.createElement('div');d.textContent=s==null?'':s;return d.innerHTML}
  function fail(msg){app.innerHTML='<div class="state">'+esc(msg)+'</div>'}
  function say(msg){if(window.toast)window.toast(msg)}

  if(typeof firebase==='undefined'){fail('連線失敗，請檢查網路後重新整理。');return}
  var params=new URLSearchParams(location.search);
  var id=params.get('id');
  if(!id||!/^[A-Za-z0-9_-]{4,64}$/.test(id)){fail('連結無效：缺少投票編號');return}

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

  var tz=(Intl.DateTimeFormat().resolvedOptions().timeZone)||'';
  var fmtDay=function(d){return d.toLocaleDateString('zh-TW',{month:'long',day:'numeric',weekday:'short'})};
  var fmtT=function(d){return d.toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false})};
  function toDate(v){return v&&v.toDate?v.toDate():new Date(v)}

  var poll=null, responses={}, me=null, mine=null, picked={}, dirty=false, saving=false;

  var pollRef=db.collection('scheduling_polls').doc(id);
  pollRef.onSnapshot(function(doc){
    if(!doc.exists){fail('找不到這個投票，可能已被發起人刪除');return}
    poll=doc.data();
    render();
  },function(e){console.error(e);fail('載入失敗，請稍後再試')});

  pollRef.collection('responses').onSnapshot(function(snap){
    responses={};
    snap.forEach(function(d){responses[d.id]=d.data()});
    if(me&&responses[me.uid]&&!dirty){
      mine=responses[me.uid];
      picked={};(mine.slotIds||[]).forEach(function(s){picked[s]=true});
    }
    render();
  },function(e){console.error(e)});

  auth.onAuthStateChanged(function(u){
    if(u){
      me=u;
      if(responses[u.uid]&&!dirty){
        mine=responses[u.uid];
        picked={};(mine.slotIds||[]).forEach(function(s){picked[s]=true});
      }
      render();
    }else{
      auth.signInAnonymously().catch(function(e){
        console.error(e);
        say('無法建立匿名身分，暫時只能瀏覽');
      });
    }
  });

  function tally(){
    var t={};
    Object.keys(responses).forEach(function(uid){
      var r=responses[uid];
      (r.slotIds||[]).forEach(function(s){(t[s]=t[s]||[]).push(r.name||'匿名')});
    });
    return t;
  }

  function render(){
    if(!poll)return;
    var closed=poll.status!=='open';
    var slots=(poll.slots||[]).map(function(s){return{id:s.id,start:toDate(s.start),end:toDate(s.end)}})
      .sort(function(a,b){return a.start-b.start});
    var finalSlot=closed&&poll.finalSlotId?slots.filter(function(s){return s.id===poll.finalSlotId})[0]:null;
    var t=tally();
    var voters=Object.keys(responses).length;
    var max=0;slots.forEach(function(s){max=Math.max(max,(t[s.id]||[]).length)});

    document.title=(poll.title||'約時間投票')+' · Secalender';
    head.innerHTML=
      '<div class="badge'+(finalSlot?' done':'')+'">'+(finalSlot?'已定案':(closed?'投票已結束':'約時間投票'))+'</div>'+
      '<h1 class="display" style="font-size:2rem">'+esc(poll.title||'約時間')+'</h1>'+
      (poll.creatorName?'<p class="by">由 '+esc(poll.creatorName)+' 發起</p>':'')+
      '<p class="meta">'+[poll.location?esc(poll.location):'', poll.durationMin?'約 '+poll.durationMin+' 分鐘':'',
        voters+' 人已回覆'].filter(Boolean).join(' · ')+'</p>';

    var html='';
    if(finalSlot){
      html+='<div class="addbox"><h3>時間定在 '+esc(fmtDay(finalSlot.start)+' '+fmtT(finalSlot.start)+'–'+fmtT(finalSlot.end))+'</h3>'+
        '<p>下載 .ics 加入 iPhone、Google 或 Outlook 行事曆。</p>'+
        '<div class="actions"><button class="btn" id="btnIcs" type="button">加入行事曆</button>'+
        '<a class="btn quiet" href="https://apps.apple.com/tw/app/secalender/id6743923504">取得 Secalender</a></div></div>';
    }

    html+='<p class="tz">時間以你的時區顯示'+(tz?'（'+esc(tz)+'）':'')+(closed?'':'，勾選所有你可以的時段')+'</p>';
    slots.forEach(function(s){
      var names=t[s.id]||[], n=names.length;
      var cls='slot'+(closed?' locked':'')+(max>0&&n===max&&!finalSlot?' best':'')+(finalSlot&&finalSlot.id===s.id?' final':'');
      html+='<label class="'+cls+'">'+
        (closed?'<span></span>':'<input type="checkbox" data-slot="'+esc(s.id)+'"'+(picked[s.id]?' checked':'')+'>')+
        '<div><div class="when">'+esc(fmtDay(s.start))+'<small>'+fmtT(s.start)+'–'+fmtT(s.end)+'</small></div>'+
        (n?'<div class="who">'+esc(names.join('、'))+'</div>':'')+'</div>'+
        '<div class="cnt">'+n+' 票</div></label>';
    });

    if(!closed){
      var savedName=(mine&&mine.name)||localStorage.getItem(NAME_KEY)||'';
      var prevName=document.getElementById('voterName');
      if(prevName)savedName=prevName.value;
      html+='<div class="namebox"><input id="voterName" maxlength="40" placeholder="你的名字（大家會看到）" value="'+esc(savedName)+'">'+
        '<button class="btn" id="btnVote" type="button"'+(saving||!me?' disabled':'')+'>'+(mine?'更新我的回覆':'送出')+'</button></div>'+
        '<p class="hint">不用安裝 App 就能投票；同一個瀏覽器回來可以修改。下載 Secalender，發起自己的約時間投票。</p>';
    }

    app.innerHTML=html;
    bind(finalSlot);
  }

  function bind(finalSlot){
    Array.prototype.forEach.call(app.querySelectorAll('input[data-slot]'),function(el){
      el.addEventListener('change',function(){
        dirty=true;
        if(el.checked)picked[el.getAttribute('data-slot')]=true;
        else delete picked[el.getAttribute('data-slot')];
      });
    });
    var btn=document.getElementById('btnVote');
    if(btn)btn.addEventListener('click',submit);
    var ics=document.getElementById('btnIcs');
    if(ics&&finalSlot)ics.addEventListener('click',function(){
      window.ICS.downloadEvents(poll.title||'約時間',[{start:finalSlot.start,end:finalSlot.end,
        title:poll.title||'約時間',loc:poll.location||'',note:'由 Secalender 約時間投票定案'}],'secalender-poll.ics');
      say('已下載，開啟檔案即可加入行事曆');
    });
  }

  function submit(){
    if(!me){say('正在建立連線，請稍候再試');return}
    var name=(document.getElementById('voterName').value||'').trim();
    if(!name){say('請先填你的名字');return}
    if(name.length>40)name=name.slice(0,40);
    var valid=(poll.slotIds||[]);
    var ids=Object.keys(picked).filter(function(s){return valid.indexOf(s)>=0});
    saving=true;render();
    pollRef.collection('responses').doc(me.uid).set({
      name:name, slotIds:ids, updatedAt:firebase.firestore.FieldValue.serverTimestamp()
    }).then(function(){
      localStorage.setItem(NAME_KEY,name);
      dirty=false;saving=false;
      say(ids.length?'已送出，謝謝！':'已送出：目前沒有可以的時段');
      if(typeof gtag==='function')gtag('event','poll_vote',{slots:ids.length});
      render();
    }).catch(function(e){
      console.error(e);saving=false;render();
      say(poll.status!=='open'?'投票已結束，無法再修改':'送出失敗，請稍後再試');
    });
  }
})();
