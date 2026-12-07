/* =====================================================================
   app.js – Trình xem Markdown (upmd)
   Toàn bộ logic: thư viện, chú thích, ghi chú giấy note, danh sách chú thích,
   đọc thành tiếng, nền sao, tùy chỉnh hiển thị, sao lưu/khôi phục.
   Cần nạp SAU marked.min.js và purify.min.js (xem cuối index.html).
   ===================================================================== */
(function(){
  var $=function(id){return document.getElementById(id)};
  var drop=$('drop'),doc=$('doc'),src=$('src'),view=$('view'),paste=$('paste'),tb=$('tb'),list=$('list');
  var snEl=$('sn'),ttsEl=$('tts'),ttsBtn=$('ttsBtn'),stT=$('stT'),vp=$('vp');
  var showSource=false,cur=null,baseHTML='',pend=null,editId=null,records=[],notes=[];
  var plain='',headOffs=[],snId=null,snNew=false,annFilter='',curWords=0;
  var ttsGen=0,ttsIdx=0,ttsPaused=false,ttsU=null;
  var COLORS=[['y','Vàng','#ffce3c'],['g','Xanh lá','#58c878'],['b','Xanh dương','#5aa0ff'],['p','Hồng','#ff78aa']];
  var coarse=matchMedia('(pointer: coarse)').matches;

  function lsGet(k){try{return localStorage.getItem(k)}catch(e){return null}}
  function lsSet(k,v){try{localStorage.setItem(k,v)}catch(e){}}
  function newId(){return Date.now().toString(36)+Math.random().toString(36).slice(2,7)}

  /* ---------- IndexedDB (v2: kho "prefs" cho ảnh nền; v3: kho "assets" cho ảnh đi kèm tệp mở từ thư mục) ---------- */
  var dbp=new Promise(function(res,rej){
    try{var q=indexedDB.open('mdviewer',3);
      q.onupgradeneeded=function(){var d=q.result;
        if(!d.objectStoreNames.contains('files'))d.createObjectStore('files',{keyPath:'id'});
        if(!d.objectStoreNames.contains('prefs'))d.createObjectStore('prefs');
        if(!d.objectStoreNames.contains('assets'))d.createObjectStore('assets')};
      q.onsuccess=function(){res(q.result)};q.onerror=function(){rej(q.error)};
    }catch(e){rej(e)}
  });
  function tx(mode,fn,st){st=st||'files';return dbp.then(function(db){return new Promise(function(res,rej){
    var t=db.transaction(st,mode),r=fn(t.objectStore(st));
    t.oncomplete=function(){res(r&&r.result)};t.onerror=function(){rej(t.error)};
  })})}
  function save(){if(!cur)return;
    if(records.indexOf(cur)<0)records.unshift(cur);
    tx('readwrite',function(s){return s.put(cur)}).catch(function(){}); drawList();}
  function loadAll(){return tx('readonly',function(s){return s.getAll()}).then(function(a){
    records=(a||[]).sort(function(x,y){return y.opened-x.opened});drawList();}).catch(function(){})}

  /* ---------- Thông báo, băm nội dung, tải tệp, sao chép ---------- */
  var toastT;
  function toast(m){var t=$('toast');t.textContent=m;t.hidden=false;clearTimeout(toastT);toastT=setTimeout(function(){t.hidden=true},4500)}
  function norm(s){return s.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')}
  function hash(s){ // cyrb53 + độ dài: nhanh, đủ chính xác cho tệp văn bản
    var h1=0xdeadbeef,h2=0x41c6ce57,i,c;
    for(i=0;i<s.length;i++){c=s.charCodeAt(i);h1=Math.imul(h1^c,2654435761);h2=Math.imul(h2^c,1597334677)}
    h1=Math.imul(h1^(h1>>>16),2246822507)^Math.imul(h2^(h2>>>13),3266489909);
    h2=Math.imul(h2^(h2>>>16),2246822507)^Math.imul(h1^(h1>>>13),3266489909);
    return (h2>>>0).toString(16)+(h1>>>0).toString(16)+'.'+s.length;
  }
  function hOf(r){return r.h||(r.h=hash(norm(r.text)))}
  function uniqueName(n){
    var m=/^(.*?)(\.[^.]*)?$/.exec(n),b=m[1],e=m[2]||'',i=2;
    while(records.some(function(x){return x.name===b+' ('+i+')'+e}))i++;
    return b+' ('+i+')'+e;
  }
  function stamp(){var d=new Date(),p=function(n){return String(n).padStart(2,'0')};return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())}
  function downloadText(name,data,mime,okMsg){
    function ok(){toast(okMsg)}
    function fb(){var a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type:mime}));
      a.download=name;document.body.appendChild(a);a.click();setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},1000);ok()}
    var pr;try{pr=window.claude&&claude.use?claude.use('downloads'):null}catch(e){pr=null}
    if(!pr||!pr.then)return fb();
    pr.then(function(d){
      if(!d)return fb();
      return d.save({filename:name,data:data}).then(ok,function(e){if(!e||e.code!=='declined')toast('Không lưu được tệp "'+name+'"')});
    },fb);
  }
  function copyText(t,btn){
    function ok(){if(btn){btn.classList.add('ok');setTimeout(function(){btn.classList.remove('ok')},1500)}}
    function fb(){var a=document.createElement('textarea');a.value=t;a.style.cssText='position:fixed;top:0;opacity:0';
      document.body.appendChild(a);a.select();try{document.execCommand('copy');ok()}catch(e){}a.remove()}
    if(navigator.clipboard&&window.isSecureContext)navigator.clipboard.writeText(t).then(ok,fb);else fb();
  }

  /* ---------- Mở / đóng tài liệu ---------- */
  function readMins(t){return Math.max(1,Math.round(t.split(/\s+/).length/200))}
  /* opt.h: tên mục (slug) cần nhảy tới thay vì khôi phục vị trí đọc cũ */
  function open(rec,opt){
    if(cur&&cur!==rec){clearTimeout(posT);savePos()} // chuyển tài liệu: lưu chỗ đang đọc của tài liệu cũ
    closeNote(true); ttsStop();
    cur=rec; rec.opened=Date.now(); reatt=null;
    curWords=rec.text.split(/\s+/).filter(Boolean).length;
    ttsDocLang=ttsLangOf(rec.text); // ngôn ngữ chính của tài liệu, để chọn giọng đọc
    document.body.classList.add('has-doc');
    baseHTML=markAssets(resolveRel(render(rec.text),rec.src),rec);
    var up=upgrade(rec,plainOf(baseHTML)),announce=rec.announce; delete rec.announce;
    src.textContent=rec.text;
    $('findBtn').hidden=false; $('exBtn').hidden=false;
    $('name').textContent=rec.name+' · ~'+readMins(rec.text)+' phút đọc'; $('name').title=rec.name;
    document.title=rec.name+' – Trình xem Markdown';
    drop.style.display='none'; view.hidden=false; setMode(false);
    paint(); hideTb(); closeLib(); updDock(); restorePos(rec,opt&&opt.h); save();
    setHash(opt&&opt.h); addTab(rec.id); syncSaveBtn();
    if(up&&up.total&&(announce||up.lostNew||up.back)){
      var m=announce?'Đã gắn lại '+up.kept+'/'+up.total+' chú thích theo nội dung mới':up.back?'Đã gắn lại '+up.back+' chú thích bị lạc':'';
      if(up.lost)m+=(m?'. ':'')+up.lost+' chú thích bị lạc, xem ở tab "Chú thích"';
      toast(m); return m;
    }
    return '';
  }
  function closeDoc(){
    closeNote(true); ttsStop(); hideTb(); closeFind(); setZen(false);
    cur=null; doc.innerHTML=''; src.textContent=''; plain=''; headOffs=[];
    doc.style.display=src.style.display='none';
    view.hidden=true; $('tocBtn').hidden=true; ttsBtn.hidden=true; $('prog').style.width='0';
    $('findBtn').hidden=true; $('exBtn').hidden=true; $('ex').hidden=true;
    drop.style.display=''; $('name').textContent='Chưa mở tệp nào'; $('name').title='';
    document.title='Trình xem Markdown'; closeLib(); drawAnnList();
    document.body.classList.remove('has-doc'); heads=[]; updDock(); updStatus(); setBarHidden(false); setHash(null); syncSaveBtn(); drawHome();
  }
  function paint(){
    doc.innerHTML=baseHTML;
    doc.querySelectorAll('table').forEach(function(t){
      var w=document.createElement('div');w.className='scroll';t.parentNode.insertBefore(w,t);w.appendChild(t);});
    doc.querySelectorAll('a[href^="http"]').forEach(function(a){a.target='_blank';a.rel='noopener noreferrer'});
    applyAnns(cur.anns);
    if(cur.anns.some(noQ)){fillAnchors(cur,plain);tx('readwrite',function(s){return s.put(cur)}).catch(function(){})}
    addCopyBars();
    buildToc();
    addHeadLinks();
    addFolds(); applyFolds();
    drawAnnList();
    fillMath(); fillMermaid(); fillAssets();
    if(!ttsEl.hidden)ttsMark(ttsBlocks()[ttsIdx]);
    refind();
  }

  /* Tô màu cú pháp MỘT lần khi mở tệp (không làm ở paint() để khỏi chạy lại mỗi lần thêm chú thích).
     highlight.js chỉ bọc thêm <span>, không đổi nội dung chữ nên vị trí chú thích vẫn đúng. */
  function highlightCode(html){
    if(!window.hljs)return html;
    var t=document.createElement('template');t.innerHTML=html;
    t.content.querySelectorAll('pre code').forEach(function(c){
      var m=/language-([\w+#-]+)/.exec(c.className);
      if(!m||!hljs.getLanguage(m[1])||c.textContent.length>200000)return;
      try{c.innerHTML=hljs.highlight(c.textContent,{language:m[1],ignoreIllegals:true}).value;c.classList.add('hljs')}catch(e){}
    });
    return t.innerHTML;
  }

  /* ---------- Dựng Markdown: công thức toán ($...$, $$...$$, \(...\), \[...\]) và sơ đồ mermaid ----------
     Công thức và sơ đồ nằm trong phần tử có [data-noann]: phần chữ bên trong KHÔNG được tính vào
     "toàn văn" dùng để định vị chú thích, nên việc vẽ chúng (bất đồng bộ) không làm lệch chú thích. */
  /* Phiên bản cách dựng (đổi cách dựng => chữ hiển thị đổi => chú thích cũ cần gắn lại):
     v1 = Markdown thường; v2 = + công thức, sơ đồ; v3 = + chú thích cuối trang, khung chú ý (> [!NOTE]);
     v4 = bộ lọc HTML chặt hơn (bỏ <style>, <form>, nút bấm, thuộc tính style… giống cách GitHub hiển thị) */
  var RV=4;
  /* Chặn các thẻ có thể dùng để giả giao diện ứng dụng (ví dụ ô đăng nhập giả) hoặc đổi kiểu dáng cả trang.
     DOMPurify vốn đã bỏ <script>, <iframe>, <object>, thuộc tính onclick…; đây là lớp chặn thêm. */
  var SAN_STRICT={FORBID_TAGS:['style','form','button','textarea','select','option','dialog','link','meta','base'],FORBID_ATTR:['style','formaction']};
  var fn=null; // chú thích cuối trang của lần dựng đang chạy
  function fnId(id){return String(id).replace(/[^\w-]/g,function(c){return '_'+c.charCodeAt(0)})}
  var FN_EXT=[{
    name:'fnDef',level:'block',
    start:function(s){var m=/^\[\^[^\]\s]+\]:/m.exec(s);return m?m.index:undefined},
    tokenizer:function(s){
      var m=/^\[\^([^\]\s]+)\]:[ \t]*([^\n]*(?:\n(?:[ \t]{2,}|\t)[^\n]*)*)(?:\n+|$)/.exec(s);
      if(!m)return;
      var t={type:'fnDef',raw:m[0],id:m[1],text:m[2].replace(/\n[ \t]+/g,'\n').trim(),tokens:[]};
      this.lexer.inline(t.text,t.tokens);
      if(fn&&!fn.has[t.id]){fn.has[t.id]=true;fn.tok[t.id]=t.tokens}
      return t;
    },
    renderer:function(t){if(fn&&fn.tok[t.id]===t.tokens)fn.defs[t.id]=this.parser.parseInline(t.tokens);return ''}
  },{
    name:'fnRef',level:'inline',
    start:function(s){var i=s.indexOf('[^');return i<0?undefined:i},
    tokenizer:function(s){var m=/^\[\^([^\]\s]+)\]/.exec(s);if(m)return {type:'fnRef',raw:m[0],id:m[1]}},
    renderer:function(t){
      if(!fn||!fn.has[t.id])return esc(t.raw); // không có định nghĩa: giữ nguyên chữ
      var n=fn.order.indexOf(t.id);if(n<0){fn.order.push(t.id);n=fn.order.length-1}
      var c=(fn.cnt[t.id]=(fn.cnt[t.id]||0)+1),s=fnId(t.id);
      return '<sup class="fnref" data-noann><a href="#fn-'+s+'" id="fnref-'+s+(c>1?'-'+c:'')+'" aria-label="Chú thích '+(n+1)+'">'+(n+1)+'</a></sup>';
    }
  }];
  function fnSection(){
    var ids=fn.order.filter(function(id){return fn.defs[id]!=null});
    if(!ids.length)return '';
    return '<section class="footnotes"><hr><ol>'+ids.map(function(id){var s=fnId(id);
      return '<li id="fn-'+s+'">'+fn.defs[id]+' <a href="#fnref-'+s+'" class="fnback" data-noann aria-label="Quay lại chỗ trích dẫn" title="Quay lại chỗ trích dẫn">↩</a></li>'}).join('')+'</ol></section>';
  }
  /* Khung chú ý kiểu GitHub: > [!NOTE] / [!TIP] / [!IMPORTANT] / [!WARNING] / [!CAUTION] */
  var CALL={note:'Ghi chú',tip:'Mẹo',important:'Quan trọng',warning:'Cảnh báo',caution:'Thận trọng'};
  function callouts(html){
    if(html.indexOf('[!')<0)return html;
    var t=document.createElement('template');t.innerHTML=html;
    t.content.querySelectorAll('blockquote').forEach(function(bq){
      var p=bq.firstElementChild;if(!p||p.tagName!=='P')return;
      var n=p.firstChild;if(!n||n.nodeType!==3)return;
      var m=/^\s*\[!(note|tip|important|warning|caution)\][ \t]*\n?/i.exec(n.nodeValue);if(!m)return;
      n.nodeValue=n.nodeValue.slice(m[0].length);
      if(n.nodeValue===''&&p.firstChild===n){n.remove();while(p.firstChild&&p.firstChild.nodeName==='BR')p.firstChild.remove()}
      if(!p.textContent.trim()&&!p.querySelector('img'))p.remove();
      var k=m[1].toLowerCase(),h=document.createElement('p');
      bq.classList.add('callout','co-'+k);
      h.className='co-t';h.setAttribute('data-noann','');h.textContent=CALL[k];
      bq.insertBefore(h,bq.firstChild);
    });
    return t.innerHTML;
  }
  function makeMd(withFn){
    var m=marked.Marked?new marked.Marked():marked;
    m.use({gfm:true,breaks:false,extensions:MATH_EXT.concat(withFn?FN_EXT:[]),renderer:{code:MMD_CODE}});
    return m;
  }
  var MATH_EXT=[{
      name:'mathBlock',level:'block',
      start:function(s){var m=/^(\$\$|\\\[)/m.exec(s);return m?m.index:undefined},
      tokenizer:function(s){
        var m=/^\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/.exec(s)||/^\\\[([\s\S]+?)\\\][ \t]*(?:\n+|$)/.exec(s);
        if(m&&m[1].trim())return {type:'mathBlock',raw:m[0],text:m[1].trim()};
      },
      renderer:function(t){return '<div class="math math-d" data-noann data-d="1" data-tex="'+esc(t.text)+'">'+esc(t.text)+'</div>\n'}
    },{
      name:'mathInline',level:'inline',
      start:function(s){var m=/(^|[^\\])(\$|\\\()/.exec(s);return m?m.index+m[1].length:undefined},
      tokenizer:function(s){
        var m=/^\$\$(?!\s)([^$]+?)\$\$/.exec(s),d=!!m;
        if(!m)m=/^\$(?![\s$])((?:\\.|[^\\$\n])+?)(?<![\s\\])\$(?!\d)/.exec(s); // "$5 và $10" không bị coi là công thức
        if(!m)m=/^\\\(([\s\S]+?)\\\)/.exec(s);
        if(m)return {type:'mathInline',raw:m[0],text:m[1],d:d};
      },
      renderer:function(t){return '<span class="math'+(t.d?' math-d':'')+'" data-noann'+(t.d?' data-d="1"':'')+' data-tex="'+esc(t.text)+'">'+esc(t.text)+'</span>'}
    }];
  function MMD_CODE(code,lang){
    if(code&&typeof code==='object'){lang=code.lang;code=code.text}
    if(String(lang||'').trim().split(/\s/)[0].toLowerCase()==='mermaid')
      return '<div class="mmd" data-noann><pre class="mmd-src">'+esc(code)+'</pre></div>\n';
    return false;
  }
  var md2=makeMd(false),md3=makeMd(true);
  /* Dựng theo đúng phiên bản ver (mặc định: mới nhất). Bản cũ chỉ dùng để tính lại vị trí chú thích cũ. */
  function render(text,ver){
    ver=ver||RV;
    if(ver<=1)return DOMPurify.sanitize(marked.parse(text,{gfm:true,breaks:false}));
    if(ver===2)return highlightCode(DOMPurify.sanitize(md2.parse(text)));
    fn={has:{},tok:{},defs:{},order:[],cnt:{}};
    var html;
    try{html=md3.parse(text)+fnSection()}finally{fn=null}
    return highlightCode(callouts(ver===3?DOMPurify.sanitize(html):DOMPurify.sanitize(html,SAN_STRICT)));
  }
  function textWalker(root){
    return document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:function(n){
      var p=n.parentNode;return p&&p.closest&&p.closest('[data-noann]')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT}});
  }
  function plainOf(html){
    var t=document.createElement('template');t.innerHTML=html;
    var w=textWalker(t.content),n,o=[];while((n=w.nextNode()))o.push(n.nodeValue);return o.join('');
  }

  /* ---------- Neo chú thích: lưu đoạn trích + ngữ cảnh để gắn lại khi nội dung đổi ---------- */
  var CTX=32;
  function anchor(a,p){a.q=p.slice(a.s,a.e);a.pre=p.slice(Math.max(0,a.s-CTX),a.s);a.suf=p.slice(a.e,a.e+CTX)}
  function noQ(a){return typeof a.q!=='string'}
  function fillAnchors(rec,p){rec.anns.forEach(function(a){if(noQ(a))anchor(a,p)});rec.plen=p.length}
  /* Bảo đảm mọi chú thích đã có neo, tính theo đúng cách dựng mà vị trí s/e đang dùng */
  function ensureAnchors(rec){
    if(rec.anns.some(noQ))fillAnchors(rec,plainOf(render(rec.text,rec.rv||1)));
  }
  function ctxScore(p,s,e,a){
    var k=0,pre=a.pre||'',suf=a.suf||'';
    while(k<pre.length&&s-1-k>=0&&p.charAt(s-1-k)===pre.charAt(pre.length-1-k))k++;
    var j=0;while(j<suf.length&&e+j<p.length&&p.charAt(e+j)===suf.charAt(j))j++;
    return k+j;
  }
  function normMap(s){ // gộp khoảng trắng + chữ thường, kèm bảng ánh xạ về vị trí gốc
    var o=[],map=[],sp=false,i,c;
    for(i=0;i<s.length;i++){c=s.charAt(i);
      if(/\s/.test(c)){if(!sp&&o.length){o.push(' ');map.push(i)}sp=true;continue}
      sp=false;o.push(c.toLowerCase().charAt(0));map.push(i)}
    if(o[o.length-1]===' '){o.pop();map.pop()}
    return {s:o.join(''),map:map};
  }
  /* Tìm vị trí mới của chú thích trong toàn văn p. hint = vị trí dự đoán (theo tỉ lệ vị trí cũ). */
  function locate(a,p,np,hint){
    var q=a.q,best=null,bs=-1e9,i,n;
    if(!q||!q.trim())return null;
    function pick(s,e,score){if(score>bs){bs=score;best={s:s,e:e}}}
    function near(s){return 1-Math.min(1,Math.abs(s-hint)/(p.length+1))} // 0..1, càng gần càng cao
    // 1) khớp chính xác, ưu tiên ngữ cảnh rồi tới khoảng cách
    for(i=p.indexOf(q),n=0;i>=0&&n<2000;i=p.indexOf(q,i+1),n++)pick(i,i+q.length,ctxScore(p,i,i+q.length,a)+near(i));
    if(best)return best;
    // 2) bỏ qua khác biệt khoảng trắng / hoa thường
    var nq=normMap(q).s;
    if(nq.length>=3){
      for(i=np.s.indexOf(nq),n=0;i>=0&&n<2000;i=np.s.indexOf(nq,i+1),n++){
        var s=np.map[i],e=np.map[i+nq.length-1]+1;pick(s,e,ctxScore(p,s,e,a)+near(s))}
      if(best)return best;
    }
    // 3) đoạn dài bị sửa ở giữa: khớp phần đầu + phần cuối, độ dài hợp lý
    if(q.length>=12){
      var k=Math.min(24,Math.floor(q.length/3)),head=q.slice(0,k),tail=q.slice(-k);
      for(i=p.indexOf(head),n=0;i>=0&&n<500;i=p.indexOf(head,i+1),n++){
        var lim=i+Math.round(q.length*1.6)+20,j=p.indexOf(tail,i+k);
        if(j<0||j+k>lim)continue;
        var len=j+k-i;if(len<q.length*.5)continue;
        pick(i,j+k,near(i)-Math.abs(len-q.length)/q.length);
      }
      if(best)return best;
    }
    return null;
  }
  /* Gắn lại toàn bộ chú thích (kể cả những cái đang "bị lạc") vào toàn văn mới p */
  function reanchor(rec,p){
    var np=normMap(p),old=rec.plen||p.length,kept=[],lost=[],moved=0,back=0,lost0=(rec.lost||[]).length;
    function one(a,wasLost){
      var r=locate(a,p,np,a.s/old*p.length);
      if(r){if(wasLost)back++;else if(r.s!==a.s||r.e!==a.e)moved++;a.s=r.s;a.e=r.e;anchor(a,p);kept.push(a)}
      else lost.push(a);
    }
    rec.anns.forEach(function(a){one(a,false)});
    (rec.lost||[]).forEach(function(a){one(a,true)});
    rec.anns=kept;rec.lost=lost;rec.plen=p.length;
    return {total:kept.length+lost.length,kept:kept.length,moved:moved,back:back,lost:lost.length,lostNew:Math.max(0,lost.length-lost0)};
  }
  /* Đưa bản ghi về cách dựng hiện tại; trả về kết quả gắn lại (nếu có) */
  function upgrade(rec,p){
    var res=null;
    rec.anns=rec.anns||[];
    if((rec.rv||1)<RV&&(rec.anns.length||(rec.lost||[]).length)){
      var op=plainOf(render(rec.text,rec.rv||1));fillAnchors(rec,op); // vị trí cũ tính theo cách dựng cũ
      if(op!==p)rec.reanchor=true;
    }else if(rec.anns.some(noQ))fillAnchors(rec,p);
    if(rec.reanchor){res=reanchor(rec,p);delete rec.reanchor}
    rec.rv=RV;rec.plen=p.length;
    return res;
  }

  /* ---------- Vẽ công thức (KaTeX) và sơ đồ (Mermaid): chỉ tải thư viện khi tài liệu cần ---------- */
  var KJS='https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.js',KCSS='https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.css';
  var MJS='https://cdn.jsdelivr.net/npm/mermaid@10.9.1/dist/mermaid.min.js';
  /* Mã băm SRI của thư viện tải từ CDN: nội dung không khớp thì trình duyệt từ chối chạy.
     Khi nâng phiên bản thư viện phải tính lại mã (sha384, dạng base64). */
  var SRI={};
  SRI[KJS]='sha384-XjKyOOlGwcjNTAIQHIpgOno0Hl1YQqzUOEleOLALmuqehneUG+vnGctmUb0ZY0l8';
  SRI[KCSS]='sha384-n8MVd4RsNIU0tAv4ct0nTaAbDJwPJzDEaqSD1odI+WdtXRGWt2kTvGFasHpSy3SV';
  SRI[MJS]='sha384-WmdflGW9aGfoBdHc4rRyWzYuAjEmDwMdGdiPNacbwfGKxBW/SO6guzuQ76qjnSlr';
  var libs={},mathCache=new Map(),mmdCache=new Map(),mmdN=0,mmdQ=Promise.resolve(),mmdTheme=null;
  function loadScript(u){
    if(!libs[u])libs[u]=new Promise(function(res,rej){var s=document.createElement('script');s.src=u;s.async=true;
      if(SRI[u]){s.integrity=SRI[u];s.crossOrigin='anonymous'}s.referrerPolicy='no-referrer';
      s.onload=res;s.onerror=function(){delete libs[u];s.remove();rej()};document.head.appendChild(s)});
    return libs[u];
  }
  function loadCss(u){
    if(document.querySelector('link[href="'+u+'"]'))return;
    var l=document.createElement('link');l.rel='stylesheet';
    if(SRI[u]){l.integrity=SRI[u];l.crossOrigin='anonymous'}l.referrerPolicy='no-referrer';
    l.href=u;document.head.appendChild(l);
  }
  function fillMath(){
    var els=doc.querySelectorAll('.math');if(!els.length)return;
    if(!window.katex){loadCss(KCSS);loadScript(KJS).then(function(){if(cur)fillMath()},function(){toast('Không tải được thư viện công thức toán, hãy kiểm tra mạng')});return}
    els.forEach(function(el){
      var d=el.dataset.d==='1',tex=el.dataset.tex||'',k=(d?'D':'I')+tex,h=mathCache.get(k);
      if(h==null){try{h=katex.renderToString(tex,{displayMode:d,throwOnError:false,output:'htmlAndMathml'})}catch(e){h=''}mathCache.set(k,h)}
      if(h){el.innerHTML=h;el.title=tex}
    });
  }
  function isDark(){var t=document.documentElement.getAttribute('data-theme');return t?t==='dark':matchMedia('(prefers-color-scheme: dark)').matches}
  function mmdShow(el,v){
    if(!el.isConnected)return;
    if(typeof v==='string'){el.innerHTML=v;return}
    el.innerHTML='';var er=document.createElement('div'),pre=document.createElement('pre');
    er.className='mmd-err';er.textContent='Không vẽ được sơ đồ: '+v.err;pre.className='mmd-src';pre.textContent=el._src;
    el.appendChild(er);el.appendChild(pre);
  }
  function fillMermaid(){
    var els=doc.querySelectorAll('.mmd');if(!els.length)return;
    if(!window.mermaid){loadScript(MJS).then(function(){if(cur)fillMermaid()},function(){toast('Không tải được thư viện sơ đồ, hãy kiểm tra mạng')});return}
    var th=isDark()?'dark':'default';
    els.forEach(function(el){
      if(el._src==null){var s=el.querySelector('.mmd-src');el._src=s?s.textContent:''}
      var k=th+'\n'+el._src,v=mmdCache.get(k);
      if(v!=null){mmdShow(el,v);return}
      mmdQ=mmdQ.then(function(){ // vẽ lần lượt từng sơ đồ
        if(mmdCache.has(k)){mmdShow(el,mmdCache.get(k));return}
        if(mmdTheme!==th){mermaid.initialize({startOnLoad:false,securityLevel:'strict',theme:th,fontFamily:'system-ui,-apple-system,"Segoe UI",sans-serif'});mmdTheme=th}
        var id='mmd'+(++mmdN);
        return mermaid.render(id,el._src).then(function(r){mmdCache.set(k,r.svg);mmdShow(el,r.svg)},function(e){
          var x={err:String(e&&e.message||e).split('\n')[0]};mmdCache.set(k,x);mmdShow(el,x);
          var junk=document.getElementById('d'+id);if(junk)junk.remove();
        });
      });
    });
  }

  /* Tô toàn bộ chú thích trong MỘT lần duyệt văn bản:
     1) cắt các nút chữ tại mọi điểm đầu/cuối chú thích,
     2) bọc các đoạn nằm trong mỗi chú thích.
     Đồng thời ghi lại toàn văn (plain) và vị trí các tiêu đề để dựng danh sách chú thích. */
  function applyAnns(anns){
    var w=textWalker(doc),n,nodes=[],parts=[],segs=[],pos=0,ci=0,lastH=null;
    var cuts=[];anns.forEach(function(a){cuts.push(a.s,a.e)});cuts.sort(function(x,y){return x-y});
    while((n=w.nextNode()))nodes.push(n);
    headOffs=[];
    nodes.forEach(function(n){
      var v=n.nodeValue,l=v.length,st=pos;parts.push(v);pos+=l;
      if(!l)return;
      var hh=n.parentNode.closest&&n.parentNode.closest('h1,h2,h3,h4');
      if(hh&&hh!==lastH){lastH=hh;headOffs.push({el:hh,off:st})}
      while(ci<cuts.length&&cuts[ci]<=st)ci++;
      var node=n,base=st,k=ci;
      while(k<cuts.length&&cuts[k]<st+l){
        if(cuts[k]>base){var rest=node.splitText(cuts[k]-base);segs.push({n:node,s:base,e:cuts[k]});node=rest;base=cuts[k]}
        k++;
      }
      segs.push({n:node,s:base,e:st+l});
    });
    plain=parts.join('');
    anns.forEach(function(a){
      var lo=0,hi=segs.length,made=[];
      while(lo<hi){var m=(lo+hi)>>1;if(segs[m].e<=a.s)lo=m+1;else hi=m}
      for(var i=lo;i<segs.length&&segs[i].s<a.e;i++){
        var sg=segs[i];if(!sg.n.nodeValue.trim())continue;
        var el=document.createElement(a.t==='hl'?'mark':'span');
        el.className='a '+a.t+(a.txt?' hn':''); el.dataset.id=a.id;
        if(a.t==='hl')el.dataset.c=a.c||'y';
        if(a.txt)el.title=a.txt;
        sg.n.parentNode.insertBefore(el,sg.n); el.appendChild(sg.n); made.push(el);
      }
      if(made.length)made[made.length-1].classList.add('last');
    });
  }
  function annText(a){return plain.slice(a.s,a.e).replace(/\s+/g,' ').trim()}
  function annHead(a){var h='';for(var i=0;i<headOffs.length&&headOffs[i].off<=a.s;i++)h=headOffs[i].el.textContent.trim();return h}
  function colorOf(c){for(var i=0;i<COLORS.length;i++)if(COLORS[i][0]===c)return COLORS[i];return COLORS[0]}
  function annColor(a){return a.t==='hl'?colorOf(a.c)[2]:a.t==='ul'?'var(--accent)':'#e6c200'}
  function annLabel(a){return a.t==='hl'?'Highlight '+colorOf(a.c)[1].toLowerCase():a.t==='ul'?'Gạch chân':'Ghi chú'}

  /* ---------- Sao chép code / bảng ---------- */
  var IC_CP='<svg class="cp" viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg><svg class="ck" viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>';
  var IC_WP='<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h13a3 3 0 0 1 0 6h-4m0 0l2-2m-2 2l2 2M4 18h5"/></svg>';
  function mkBtn(icon,label,fn){var b=document.createElement('button');b.innerHTML=icon;b.setAttribute('aria-label',label);b.title=label;b.addEventListener('click',fn);return b}
  function decorate(el,label,getText,canWrap){
    var box=document.createElement('div'),h=document.createElement('div'),acts=document.createElement('div');
    box.className='cb';h.className='cbh';h.dataset.l=label;acts.className='acts';
    if(canWrap){var w=mkBtn(IC_WP,'Xuống dòng',function(){var on=el.classList.toggle('wrap');w.setAttribute('aria-pressed',String(on))});
      w.setAttribute('aria-pressed','false');acts.appendChild(w)}
    var c=mkBtn(IC_CP,'Sao chép',function(){copyText(getText(),c)});acts.appendChild(c);
    h.appendChild(acts);el.parentNode.insertBefore(box,el);box.appendChild(h);box.appendChild(el);
  }
  function addCopyBars(){
    doc.querySelectorAll('pre').forEach(function(p){
      if(p.closest('.mmd'))return;
      var c=p.querySelector('code'),m=c&&/language-([\w+#-]+)/.exec(c.className);
      decorate(p,m?m[1]:'Mã',function(){return (c||p).textContent.replace(/\n$/,'')},true);
    });
    doc.querySelectorAll('.mmd').forEach(function(d){
      decorate(d,'Sơ đồ',function(){if(d._src==null){var s=d.querySelector('.mmd-src');d._src=s?s.textContent:''}return d._src.replace(/\n$/,'')},false);
    });
    doc.querySelectorAll('.scroll').forEach(function(s){
      decorate(s,'Bảng',function(){
        return Array.prototype.map.call(s.querySelectorAll('tr'),function(r){
          return Array.prototype.map.call(r.children,function(x){return x.textContent.trim().replace(/\s+/g,' ')}).join('\t');
        }).join('\n');
      },false);
    });
  }

  function setMode(s){
    showSource=s; doc.style.display=s?'none':'block'; src.style.display=s?'block':'none';
    var vl=s?'Xem bản dựng':'Xem mã nguồn';
    view.querySelector('.lb').textContent=s?'Bản dựng':'Mã nguồn'; view.title=vl; view.setAttribute('aria-label',vl);
    view.setAttribute('aria-pressed',String(s));
    $('tocBtn').hidden=s; ttsBtn.hidden=s;
    if(s){ttsStop();closeNote(true)}
    hideTb(); updProg(); refind(); if(cur){updDock();updStatus()}
  }
  function newRec(name,text,id){return {id:id||newId(),name:name,text:text,added:Date.now(),opened:Date.now(),anns:[]}}

  /* Kiểm tra trùng khi tải lên:
     1) Trùng nội dung (dù khác tên) -> không lưu thêm, mở bản đã có.
     2) Cùng tên nhưng nội dung khác -> hỏi cập nhật (chú thích cũ được gắn lại theo nội dung mới) hoặc giữ cả hai.
     3) Tệp không phải văn bản -> bỏ qua. */
  function addFile(f,preText){return new Promise(function(res){
    if(!isMdFile(f)&&!/^text\//.test(f.type)){
      notes.push('Bỏ qua "'+f.name+'" (không phải tệp văn bản)');return res(null)}
    var r={};
    r.onload=function(){
      var text=String(r.result),h=hash(norm(text));
      var dup=records.find(function(x){return hOf(x)===h});
      if(dup){
        notes.push(dup.name===f.name?'"'+f.name+'" đã có trong thư viện, mở bản đã lưu'
          :'"'+f.name+'" trùng nội dung với "'+dup.name+'", mở bản đã lưu');
        return res(dup);
      }
      var rec=newRec(f.name,text); rec.h=h;
      var old=records.find(function(x){return x.name===f.name});
      if(old){
        var na=old.anns.length+(old.lost||[]).length;
        if(confirm('Đã có tệp "'+f.name+'" nhưng nội dung khác.\n\nOK: cập nhật bản cũ'+(na?' ('+na+' chú thích sẽ được tự gắn lại theo nội dung mới)':'')+'.\nHủy: giữ cả hai (bản mới lưu với tên khác).')){
          rec.id=old.id;rec.added=old.added;rec.pos=old.pos||0;rec.folds=old.folds;notes.push('Đã cập nhật "'+f.name+'"');
          if(na){ensureAnchors(old);rec.anns=old.anns;rec.lost=old.lost||[];rec.plen=old.plen;rec.rv=RV;rec.reanchor=true;rec.announce=true}
        }else{rec.name=uniqueName(f.name);notes.push('Đã lưu thêm bản "'+rec.name+'"')}
      }
      res(rec);
    };
    if(preText!=null){r.result=preText;return r.onload()}
    var fr=new FileReader();
    fr.onload=function(){r.result=fr.result;r.onload()};
    fr.onerror=function(){alert('Không đọc được tệp "'+f.name+'". Hãy thử lại.');res(null)};
    fr.readAsText(f,'utf-8');
  })}
  function keepRec(rec){
    records=records.filter(function(x){return x.id!==rec.id});records.unshift(rec);
    tx('readwrite',function(s){return s.put(rec)}).catch(function(){});
  }
  function relOf(f){return String(f.relPath||f.webkitRelativePath||f.name).replace(/\\/g,'/')}
  function isImgFile(f){return /^image\//.test(f.type)||/\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(f.name)}
  function isMdFile(f){return /\.(md|markdown|mdx|txt)$/i.test(f.name)||/^text\/(markdown|x-markdown)/.test(f.type)}
  function openFiles(files){
    files=Array.prototype.slice.call(files);
    var imgs=files.filter(isImgFile);
    if(imgs.length||files.some(function(f){return relOf(f).indexOf('/')>=0}))return openBundle(files);
    var p=Promise.resolve(null);notes=[];
    files.forEach(function(f){p=p.then(function(){return addFile(f)}).then(function(rec){if(rec){keepRec(rec);return rec}return null})});
    p.then(function(last){var m=last?open(last):'';if(m)notes.push(m);if(notes.length)toast(notes.join(' · '))});
  }

  /* ---------- Mở cả thư mục (hoặc nhiều tệp kèm ảnh) ----------
     Mỗi lần mở là một "gói" (bundle). Chỉ lưu những ảnh mà các tệp .md thật sự dùng tới,
     để ảnh dùng đường dẫn tương đối (./img/a.png) vẫn hiện được. */
  function normPath(p){
    var out=[];
    String(p).split('/').forEach(function(s){
      if(!s||s==='.')return;
      if(s==='..'){out.pop();return}
      try{s=decodeURIComponent(s)}catch(e){}
      out.push(s);
    });
    return out.join('/');
  }
  function dirOf(p){var a=String(p||'').split('/');a.pop();return a.join('/')}
  function isRelRef(v){return !!v&&!/^([a-z][a-z0-9+.\-]*:|\/\/|#)/i.test(v)}
  function joinPath(dir,rel){
    rel=String(rel).split(/[?#]/)[0];
    if(!isRelRef(rel)||!rel)return null;
    if(rel.charAt(0)==='/')return normPath((dir.split('/')[0]||'')+rel); // "/img/a.png": tính từ thư mục gốc đã mở
    return normPath((dir?dir+'/':'')+rel);
  }
  function refsOf(t){
    var out=[],m,re=[/!\[[^\]]*\]\(\s*<?([^)\s>]+)>?/g,/<img\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi,/^[ \t]*\[[^\]]+\]:[ \t]*<?(\S+?)>?(?:[ \t]|$)/gm];
    re.forEach(function(r){while((m=r.exec(t)))if(isRelRef(m[1]))out.push(m[1])});
    return out;
  }
  function openBundle(files){
    var mds=files.filter(isMdFile),imgs=files.filter(isImgFile);
    if(!mds.length){toast('Không có tệp Markdown nào trong những gì bạn vừa chọn');return}
    if(mds.length>20&&!confirm('Thư mục có '+mds.length+' tệp Markdown. Mở tất cả vào thư viện?'))return;
    toast('Đang đọc '+mds.length+' tệp…');
    Promise.all(mds.map(function(f){return f.text().then(function(t){return {f:f,t:t,path:normPath(relOf(f))}},function(){return null})})).then(function(list){
      list=list.filter(Boolean);
      var byPath={},need={},missing=0,bid=newId();
      imgs.forEach(function(f){byPath[normPath(relOf(f))]=f});
      list.forEach(function(m){refsOf(m.t).forEach(function(r){
        var p=joinPath(dirOf(m.path),r);if(!p)return;
        if(byPath[p]){if(byPath[p].size<=20e6)need[p]=byPath[p]}
        else if(/\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(p))missing++;
      })});
      var keys=Object.keys(need);
      var stored=keys.length?tx('readwrite',function(s){keys.forEach(function(k){s.put(need[k],bid+'\n'+k)})},'assets').then(function(){return true},function(){return false}):Promise.resolve(true);
      return stored.then(function(ok){
        notes=[];var p=Promise.resolve(),opened=[],oldB={};
        list.forEach(function(m){p=p.then(function(){return addFile(m.f,m.t)}).then(function(rec){
          if(!rec)return;
          if(rec.bundle&&rec.bundle!==bid)oldB[rec.bundle]=1;
          rec.bundle=bid;rec.path=m.path;keepRec(rec);
          if(opened.indexOf(rec)<0)opened.push(rec);
        })});
        return p.then(function(){
          Object.keys(oldB).forEach(function(b){if(!records.some(function(r){return r.bundle===b}))dropBundle(b)});
          if(!opened.length){if(notes.length)toast(notes.join(' · '));return}
          // mở README hoặc index trước, nếu có
          var first=opened.find(function(r){return /^(readme|index)\.(md|markdown)$/i.test(r.name)})||opened[0];
          var m=open(first);
          var msg=(opened.length>1?'Đã thêm '+opened.length+' tệp':'Đã mở "'+first.name+'"')+(keys.length?', kèm '+keys.length+' ảnh':'')+
            (!ok?' (không lưu được ảnh vào trình duyệt)':'')+(missing?'. Thiếu '+missing+' ảnh không có trong thư mục':'');
          toast([msg].concat(notes.length>3?[]:notes).concat(m?[m]:[]).join(' · '));
        });
      });
    });
  }
  /* Ảnh trong tài liệu thuộc gói: đổi src tương đối thành khóa trong kho ảnh, nạp sau khi vẽ trang */
  function markAssets(html,rec){
    if(!rec.bundle)return html;
    var t=document.createElement('template'),dir=dirOf(rec.path||rec.name);t.innerHTML=html;
    t.content.querySelectorAll('img[src]').forEach(function(im){
      var p=joinPath(dir,im.getAttribute('src'));if(!p)return;
      im.setAttribute('data-asset',p);im.removeAttribute('src');
    });
    t.content.querySelectorAll('a[href]').forEach(function(a){
      var h=a.getAttribute('href'),p=joinPath(dir,h);
      if(p&&/\.(md|markdown|mdx)$/i.test(p)){a.setAttribute('data-local',p);var hh=h.split('#')[1];if(hh)a.setAttribute('data-h',hh)}
    });
    return t.innerHTML;
  }
  var assetUrls=new Map();
  function markMissing(im){
    im.classList.add('missing');
    im.title='Không có ảnh "'+im.dataset.asset+'" trong thư mục đã mở';
    if(!im.alt)im.alt=im.dataset.asset;
  }
  function fillAssets(){
    if(!cur||!cur.bundle)return;
    var b=cur.bundle,want={};
    doc.querySelectorAll('img[data-asset]').forEach(function(im){
      var k=b+'\n'+im.dataset.asset,u=assetUrls.get(k);
      if(u==='x')markMissing(im);else if(u&&u!=='…')im.src=u;else if(!u)want[k]=1;
    });
    Object.keys(want).forEach(function(k){
      assetUrls.set(k,'…');
      tx('readonly',function(s){return s.get(k)},'assets').then(function(bl){
        var url=bl?URL.createObjectURL(bl):'x';assetUrls.set(k,url);
        if(cur&&cur.bundle===b)doc.querySelectorAll('img[data-asset]').forEach(function(im){
          if(b+'\n'+im.dataset.asset===k){if(url==='x')markMissing(im);else im.src=url}});
      }).catch(function(){assetUrls.delete(k)});
    });
  }
  function dropBundle(b){
    tx('readwrite',function(s){return s.delete(IDBKeyRange.bound(b+'\n',b+'\n￿'))},'assets').catch(function(){});
    assetUrls.forEach(function(u,k){if(k.indexOf(b+'\n')===0){if(u&&u.indexOf('blob:')===0)URL.revokeObjectURL(u);assetUrls.delete(k)}});
  }
  /* Kéo thả thư mục: đọc đệ quy (bỏ qua node_modules, .git) */
  function entriesToFiles(items){
    var ents=[],i;
    for(i=0;i<items.length;i++){var en=items[i].webkitGetAsEntry&&items[i].webkitGetAsEntry();if(en)ents.push(en)}
    if(!ents.some(function(e){return e.isDirectory}))return null;
    var out=[],count=0;
    function walk(en,prefix){return new Promise(function(res){
      if(count>5000)return res();
      if(en.isFile){count++;en.file(function(f){f.relPath=prefix+f.name;out.push(f);res()},function(){res()});return}
      if(!en.isDirectory||/^(node_modules|\.git)$/.test(en.name))return res();
      var rd=en.createReader(),all=[];
      (function more(){rd.readEntries(function(es){
        if(!es.length){Promise.all(all.map(function(e){return walk(e,prefix+en.name+'/')})).then(res);return}
        all=all.concat(Array.prototype.slice.call(es));more();
      },function(){res()})})();
    })}
    return Promise.all(ents.map(function(e){return walk(e,'')})).then(function(){return out});
  }

  /* ---------- Chú thích: highlight / gạch chân / ghi chú ---------- */
  /* Vị trí của điểm (node, off) trong toàn văn: chỉ đếm chữ ngoài [data-noann] (công thức, sơ đồ) */
  function offsetOf(node,off){
    var r=document.createRange();r.setStart(doc,0);r.setEnd(node,off);
    var w=textWalker(doc),n,len=0;
    while((n=w.nextNode())){
      if(n===node)return len+Math.min(off,n.length);
      if(r.comparePoint(n,n.length)!==0)break; // đã vượt qua điểm cần tính
      len+=n.length;
    }
    return len;
  }
  function findAnn(id){return cur&&cur.anns.find(function(x){return x.id===id})}
  function annEl(id){return doc.querySelector('.a[data-id="'+id+'"]')}
  function placeTb(rect){
    var w=tb.offsetWidth,h=tb.offsetHeight,top;
    if(coarse){top=rect.bottom+10;if(top+h>innerHeight-8)top=rect.top-h-10} // điện thoại: tránh menu chọn chữ của hệ thống ở phía trên
    else{top=rect.top-h-8;if(top<60)top=rect.bottom+8}
    tb.style.top=Math.max(8,Math.min(innerHeight-h-8,top))+'px';
    tb.style.left=Math.max(8,Math.min(innerWidth-w-8,rect.left+rect.width/2-w/2))+'px';
  }
  function showTb(rect,mode){
    tb.innerHTML='';
    function b(cls,txt,label,fn){var x=document.createElement('button');x.className=cls;x.textContent=txt;x.title=label;x.setAttribute('aria-label',label);
      x.addEventListener('mousedown',function(e){e.preventDefault()});x.addEventListener('click',fn);tb.appendChild(x);return x}
    var a=mode==='edit'?findAnn(editId):null;
    if(mode==='add'&&reatt){
      b('nx ok','Gắn chú thích vào đây','Gắn chú thích bị lạc vào đoạn đang bôi đen',reattach);
      var s0=document.createElement('span');s0.className='sep';tb.appendChild(s0);
    }
    COLORS.forEach(function(c,i){
      var d=b('dot','','Highlight '+c[1].toLowerCase()+(mode==='add'?' (phím '+(i+1)+')':''),
        function(){mode==='add'?addAnn('hl',c[0]):setAnn('hl',c[0])});
      d.dataset.c=c[0]; if(a&&a.t==='hl'&&a.c===c[0])d.setAttribute('aria-pressed','true');
    });
    var u=b('u','U','Gạch chân'+(mode==='add'?' (phím U)':''),function(){mode==='add'?addAnn('ul'):setAnn('ul')});
    if(a&&a.t==='ul')u.setAttribute('aria-pressed','true');
    var s=document.createElement('span');s.className='sep';tb.appendChild(s);
    if(mode==='add'){
      b('nx','Ghi chú','Thêm ghi chú dạng giấy note (phím N)',function(){addAnn('nt')});
      b('nx','Đọc','Đọc từ đoạn này (phím R)',ttsFromSel);
      b('nx','Tra','Tra từ điển, dịch, tìm trên mạng (phím L)',function(){showLookup(rect)});
    }else{
      b('nx',a&&a.txt?'Sửa ghi chú':'Ghi chú','Ghi chú cho đoạn này',function(){var id=editId;hideTb();var el=annEl(id);if(el)openNote(id,el.getBoundingClientRect(),false)});
      b('nx','Sao chép','Sao chép đoạn này',function(){if(a)copyText(annText(a),this)});
      b('rm','Xóa','Xóa chú thích',removeAnn);
    }
    tb.style.display='flex'; placeTb(rect);
  }
  function hideTb(){tb.style.display='none';pend=null;editId=null}
  /* ---------- Tra từ nhanh: mở từ điển / dịch / Wikipedia / Google ở tab mới ----------
     Chỉ gửi đoạn chữ đang bôi đen, và chỉ khi người dùng bấm chọn một trang. */
  function selText(){return (pend?plain.slice(pend.s,pend.e):String(getSelection())).replace(/\s+/g,' ').trim().slice(0,300)}
  function lookupLinks(q){
    var e=encodeURIComponent(q),vi=ttsVI.test(q)||ttsDocLang==='vi'&&!/^[\x00-\x7f]+$/.test(q),word=q.split(' ').length<=3;
    var out=[];
    if(word)out.push(['Từ điển',/^[a-z' -]+$/i.test(q)&&!vi?'https://dictionary.cambridge.org/dictionary/english-vietnamese/'+encodeURIComponent(q.toLowerCase()):'https://vi.wiktionary.org/wiki/'+e,'Tra nghĩa từ']);
    out.push(['Dịch','https://translate.google.com/?sl=auto&tl='+(vi?'en':'vi')+'&op=translate&text='+e,vi?'Dịch sang tiếng Anh':'Dịch sang tiếng Việt']);
    out.push(['Wikipedia','https://'+(vi||!/^[\x00-\x7f]+$/.test(q)?'vi':'en')+'.wikipedia.org/w/index.php?search='+e,'Tìm trên Wikipedia']);
    out.push(['Google','https://www.google.com/search?q='+e,'Tìm trên Google']);
    return out;
  }
  function showLookup(rect){
    var q=selText();if(!q){hideTb();return}
    var keep=pend;tb.innerHTML='';
    var t=document.createElement('span');t.className='lkq';t.textContent='“'+(q.length>40?q.slice(0,40)+'…':q)+'”';tb.appendChild(t);
    lookupLinks(q).forEach(function(l){
      var a=document.createElement('a');a.className='btn nx';a.textContent=l[0];a.title=l[2];a.href=l[1];a.target='_blank';a.rel='noopener noreferrer';
      a.addEventListener('mousedown',function(e){e.preventDefault()});
      a.addEventListener('click',function(){setTimeout(hideTb,0)});
      tb.appendChild(a);
    });
    var back=document.createElement('button');back.className='nx';back.textContent='←';back.title='Quay lại';back.setAttribute('aria-label','Quay lại');
    back.addEventListener('mousedown',function(e){e.preventDefault()});
    back.addEventListener('click',function(){pend=keep;showTb(rect,'add')});
    tb.appendChild(back);
    pend=keep;tb.style.display='flex';placeTb(rect);
  }
  function addAnn(t,c){
    if(!pend||!cur)return;
    var a={id:newId(),s:pend.s,e:pend.e,t:t};
    if(t==='hl')a.c=c||'y'; if(t==='nt')a.txt='';
    anchor(a,plain);
    cur.anns.push(a); getSelection().removeAllRanges(); hideTb(); paint();
    var el=annEl(a.id);
    if(!el){cur.anns.pop();paint();return} // vùng chọn chỉ có khoảng trắng
    save();
    if(t==='nt')openNote(a.id,el.getBoundingClientRect(),true);
  }
  /* Chú thích bị lạc: người dùng bôi đen đoạn mới rồi bấm "Gắn chú thích vào đây" */
  var reatt=null;
  function startReattach(id){
    reatt=id; closeLib();
    toast('Bôi đen đoạn mới rồi bấm "Gắn chú thích vào đây". Nhấn Esc để hủy');
  }
  function reattach(){
    if(!pend||!cur||!reatt)return;
    var lost=cur.lost||[],a=lost.find(function(x){return x.id===reatt});
    reatt=null; if(!a){hideTb();return}
    var s=pend.s,e=pend.e; if(!plain.slice(s,e).trim()){hideTb();return}
    a.s=s;a.e=e;anchor(a,plain);
    cur.lost=lost.filter(function(x){return x!==a});cur.anns.push(a);
    getSelection().removeAllRanges(); hideTb(); paint(); save();
    toast('Đã gắn lại chú thích'); jumpTo(a.id);
  }
  function dropLost(id){
    if(!cur)return;
    cur.lost=(cur.lost||[]).filter(function(x){return id!=null&&x.id!==id});
    if(reatt&&(id==null||reatt===id))reatt=null;
    drawAnnList(); save();
  }
  function setAnn(t,c){ // đổi loại / màu, giữ nguyên ghi chú đã viết
    var a=findAnn(editId);if(!a)return;
    if(a.t==='nt'&&!a.txt&&t!=='nt')delete a.txt;
    a.t=t; if(t==='hl')a.c=c; else delete a.c;
    hideTb(); paint(); save();
  }
  function removeAnn(){
    if(!editId||!cur)return; var id=editId;
    cur.anns=cur.anns.filter(function(a){return a.id!==id});
    hideTb(); paint(); save();
  }
  var selT;
  document.addEventListener('selectionchange',function(){
    clearTimeout(selT);
    selT=setTimeout(function(){
      var sel=getSelection();
      if(!cur||showSource||!sel.rangeCount||sel.isCollapsed){if(pend)hideTb();return}
      var r=sel.getRangeAt(0);
      if(!doc.contains(r.commonAncestorContainer))return;
      var s=offsetOf(r.startContainer,r.startOffset),e=offsetOf(r.endContainer,r.endOffset);
      if(e<=s)return;
      pend={s:s,e:e}; editId=null; showTb(r.getBoundingClientRect(),'add');
    },180);
  });
  /* Bấm vào chú thích: ghi chú thì mở tờ giấy, còn lại hiện thanh sửa (đổi màu, thêm ghi chú, sao chép, xóa) */
  doc.addEventListener('click',function(e){
    if(!getSelection().isCollapsed)return;
    var el=e.target.closest&&e.target.closest('.a[data-id]');
    if(!el){if(editId)hideTb();return}
    e.stopPropagation();
    var id=el.dataset.id;
    if(snId&&snId!==id){closeNote(true);el=annEl(id);if(!el)return}
    var a=findAnn(id);if(!a)return;
    if(a.t==='nt'){hideTb();openNote(id,el.getBoundingClientRect(),false)}
    else{editId=id;pend=null;showTb(el.getBoundingClientRect(),'edit')}
  });
  document.addEventListener('click',function(e){
    if(tb.contains(e.target))return;
    if(editId)hideTb();
    if(!snEl.hidden&&!snEl.contains(e.target))closeNote(true);
  });

  /* ---------- Tờ giấy note ---------- */
  function placeNote(rect){
    if(coarse)return; // điện thoại: CSS ghim cố định ở trên
    var w=snEl.offsetWidth,h=snEl.offsetHeight,top=rect.bottom+12;
    if(top+h>innerHeight-8)top=Math.max(8,rect.top-h-12);
    snEl.style.top=top+'px';
    snEl.style.left=Math.max(8,Math.min(innerWidth-w-8,rect.left))+'px';
  }
  function openNote(id,rect,isNew){
    if(snId&&snId!==id){closeNote(true);var again=annEl(id);if(again)rect=again.getBoundingClientRect()}
    var a=findAnn(id); if(!a)return;
    snId=id; snNew=!!isNew;
    var q=annText(a);
    $('snq').textContent=q.length>90?q.slice(0,90)+'…':q;
    $('snt').value=a.txt||'';
    snEl.hidden=false; placeNote(rect);
    $('snt').focus({preventScroll:true});
  }
  /* keep=true: lưu (trống = xóa ghi chú; nếu là loại "nt" thì xóa luôn chú thích). keep=false: bỏ thay đổi. */
  function closeNote(keep){
    var id=snId; snId=null;
    if(snEl.hidden)return; snEl.hidden=true;
    if(!id||!cur)return;
    var a=findAnn(id); if(!a)return;
    var txt=$('snt').value.trim(),drop1=function(){cur.anns=cur.anns.filter(function(x){return x.id!==id})};
    if(!keep){if(snNew&&a.t==='nt'){drop1();paint();save()}return}
    if(txt){if(txt!==a.txt){a.txt=txt;paint();save()}}
    else if(a.t==='nt'){drop1();paint();save()}
    else if(a.txt){delete a.txt;paint();save()}
  }
  $('snOk').addEventListener('click',function(){closeNote(true)});
  $('snDel').addEventListener('click',function(){$('snt').value='';closeNote(true)});
  snEl.addEventListener('keydown',function(e){if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();closeNote(true)}});

  /* ---------- Danh sách chú thích + xuất ---------- */
  function sortedAnns(){return cur?cur.anns.slice().sort(function(x,y){return x.s-y.s||x.e-y.e}):[]}
  function drawAnnList(){
    var ul=$('annList');ul.innerHTML='';
    var n=cur?cur.anns.length:0,lost=cur&&cur.lost||[];
    $('annN').textContent=n||lost.length?'('+n+(lost.length?' · '+lost.length+' lạc':'')+')':'';
    var arr=sortedAnns().filter(function(a){return !annFilter||(annFilter==='nt'?(a.t==='nt'||!!a.txt):a.t===annFilter)});
    if(lost.length)drawLost(ul,lost);
    if(!arr.length){var e=document.createElement('li');e.className='empty';
      e.textContent=!cur?'Hãy mở một tệp.':n?'Không có chú thích nào khớp bộ lọc.':'Chưa có chú thích. Bôi đen chữ để highlight, gạch chân hoặc ghi chú.';
      ul.appendChild(e);return}
    arr.forEach(function(a){
      var li=document.createElement('li'),b=document.createElement('button');
      b.style.setProperty('--c',annColor(a)); b.title=annLabel(a)+' · bấm để tới đoạn này';
      var h=annHead(a);
      if(h){var hs=document.createElement('span');hs.className='ah';hs.textContent=h;b.appendChild(hs)}
      var q=document.createElement('span');q.className='aq';q.textContent='“'+annText(a)+'”';b.appendChild(q);
      if(a.txt){var ns=document.createElement('span');ns.className='an';ns.textContent=a.txt;b.appendChild(ns)}
      b.addEventListener('click',function(){jumpTo(a.id)});
      li.appendChild(b);ul.appendChild(li);
    });
  }
  /* Chú thích không tìm lại được sau khi nội dung đổi: hiện ở đầu danh sách để gắn lại hoặc xóa */
  function drawLost(ul,lost){
    var h=document.createElement('li');h.className='lostH';
    var t=document.createElement('span');t.textContent='Bị lạc sau khi tệp thay đổi ('+lost.length+')';h.appendChild(t);
    var all=document.createElement('button');all.textContent='Xóa hết';all.className='rm';
    all.addEventListener('click',function(){if(confirm('Xóa '+lost.length+' chú thích bị lạc?'))dropLost(null)});
    h.appendChild(all);ul.appendChild(h);
    lost.forEach(function(a){
      var li=document.createElement('li');li.className='lostIt';li.style.setProperty('--c',annColor(a));
      var q=document.createElement('span');q.className='aq';q.textContent='“'+(a.q||'').replace(/\s+/g,' ').trim()+'”';li.appendChild(q);
      if(a.txt){var ns=document.createElement('span');ns.className='an';ns.textContent=a.txt;li.appendChild(ns)}
      var acts=document.createElement('div');acts.className='acts';
      var g=document.createElement('button');g.textContent=reatt===a.id?'Đang chờ bôi đen…':'Gắn lại';g.className='ok';
      g.title='Bôi đen đoạn tương ứng trong tài liệu để gắn chú thích này vào';
      g.addEventListener('click',function(){startReattach(a.id)});
      var c=document.createElement('button');c.textContent='Sao chép';
      c.addEventListener('click',function(){copyText(a.q+(a.txt?'\n\n'+a.txt:''),c)});
      var d=document.createElement('button');d.textContent='Xóa';d.className='rm';
      d.addEventListener('click',function(){dropLost(a.id)});
      acts.appendChild(g);acts.appendChild(c);acts.appendChild(d);li.appendChild(acts);ul.appendChild(li);
    });
  }
  function jumpTo(id){
    var el=annEl(id);if(!el)return;
    reveal(el);
    if(innerWidth<900)closeLib();
    el.scrollIntoView({behavior:'smooth',block:'center'});
    doc.querySelectorAll('.a[data-id="'+id+'"]').forEach(function(x){x.classList.remove('flash');void x.offsetWidth;x.classList.add('flash')});
  }
  function annMd(){
    var arr=sortedAnns(),out=['# Chú thích: '+cur.name,'','_Xuất ngày '+new Date().toLocaleDateString('vi-VN')+', '+arr.length+' chú thích_',''],lastH=null;
    arr.forEach(function(a){
      var h=annHead(a)||'Phần mở đầu';
      if(h!==lastH){lastH=h;out.push('## '+h,'')}
      out.push('> '+annText(a),'','- *'+annLabel(a)+'*'+(a.txt?': '+a.txt.replace(/\n+/g,' / '):''),'');
    });
    var lost=cur.lost||[];
    if(lost.length){
      out.push('## Chú thích bị lạc','','_Không còn tìm thấy đoạn này trong bản hiện tại của tệp._','');
      lost.forEach(function(a){out.push('> '+(a.q||'').replace(/\s+/g,' ').trim(),'','- *'+annLabel(a)+'*'+(a.txt?': '+a.txt.replace(/\n+/g,' / '):''),'')});
    }
    return out.join('\n');
  }
  $('annF').addEventListener('change',function(){annFilter=this.value;drawAnnList()});
  /* Số chú thích để xuất: kể cả những cái đang bị lạc */
  function annTotal(){return cur?cur.anns.length+(cur.lost||[]).length:0}
  function annCountMsg(){var l=(cur.lost||[]).length;return cur.anns.length+' chú thích'+(l?' và '+l+' chú thích bị lạc':'')}
  $('annCp').addEventListener('click',function(){
    if(!annTotal()){toast('Tài liệu này chưa có chú thích');return}
    copyText(annMd(),this); toast('Đã sao chép '+annCountMsg());
  });
  $('annExp').addEventListener('click',function(){
    if(!annTotal()){toast('Tài liệu này chưa có chú thích');return}
    var base=cur.name.replace(/\.[^.]*$/,'');
    downloadText(base+'-chu-thich.md',annMd(),'text/markdown','Đã xuất '+annCountMsg());
  });

  /* ---------- Thư viện ---------- */
  function fmtDate(t){try{return new Date(t).toLocaleDateString('vi-VN')}catch(e){return ''}}
  function dayLabel(t){
    var d=new Date(t),n=new Date();d.setHours(0,0,0,0);n.setHours(0,0,0,0);
    var diff=Math.round((n-d)/864e5);
    if(diff<=0)return 'Hôm nay'; if(diff===1)return 'Hôm qua'; if(diff<=7)return '7 ngày qua'; if(diff<=30)return '30 ngày qua';
    return 'Tháng '+(d.getMonth()+1)+'/'+d.getFullYear();
  }
  function fold(s){ // bỏ dấu, hạ chữ thường, giữ nguyên độ dài
    s=s.normalize('NFC');var o='',i,c;
    for(i=0;i<s.length;i++){c=s.charAt(i);o+=(c==='đ'||c==='Đ')?'d':c.normalize('NFD').charAt(0).toLowerCase()}
    return o;
  }
  var fc=new WeakMap(),query='',sortBy=lsGet('md-sort')||'opened';
  function folded(r){var c=fc.get(r);
    if(!c||c.t!==r.text){c={t:r.text,n:fold(r.name),f:fold(r.text),raw:r.text.normalize('NFC')};fc.set(r,c)}return c}
  function drawList(){
    list.innerHTML='';
    drawChips();drawLHead();drawHome();
    var L=listById(curList);
    var terms=fold(query.trim()).split(/\s+/).filter(Boolean),rows=[];
    (L?listRecs(L):records).forEach(function(r){
      var c=folded(r),hit=null;
      if(terms.length){
        var nt=fold(r.anns.map(function(a){return a.txt||''}).join(' '));
        var all=c.n+' '+c.f+' '+nt;
        if(!terms.every(function(t){return all.indexOf(t)>=0}))return;
        var j=c.f.indexOf(terms[0]);
        if(j>=0)hit={a:c.raw.slice(Math.max(0,j-28),j).replace(/\s+/g,' '),m:c.raw.substr(j,terms[0].length),
          b:c.raw.slice(j+terms[0].length,j+terms[0].length+60).replace(/\s+/g,' '),pre:j>28};
      }
      rows.push({r:r,hit:hit});
    });
    // trong một danh sách: giữ thứ tự do người dùng sắp (kéo thả), không chia nhóm theo ngày
    if(!L){
      if(sortBy==='name')rows.sort(function(x,y){return x.r.name.localeCompare(y.r.name,'vi')});
      else rows.sort(function(x,y){return y.r[sortBy]-x.r[sortBy]});
    }
    if(!rows.length){var p=document.createElement('li');p.className='empty';
      p.textContent=L?(query.trim()?'Không có tệp nào trong danh sách khớp "'+query.trim()+'".':'Danh sách này chưa có tài liệu. Kéo tệp từ "Tất cả" thả vào nút danh sách, hoặc bấm 🔖 trên thanh công cụ khi đang đọc.')
        :records.length?'Không có tệp nào khớp "'+query.trim()+'".':'Chưa có tệp nào. Mở một tệp .md để lưu vào đây.';
      list.appendChild(p);return}
    var lastG=null;
    rows.forEach(function(row){
      var r=row.r;
      if(!L&&sortBy!=='name'){var g=dayLabel(r[sortBy]);
        if(g!==lastG){lastG=g;var h=document.createElement('li');h.className='grp';h.textContent=g;list.appendChild(h)}}
      var li=document.createElement('li'),b=document.createElement('button'),d=document.createElement('button');
      makeDraggable(li,r);
      if(isDone(r))li.classList.add('done');
      b.className='it'+(cur&&cur.id===r.id?' cur':'');
      var t=document.createElement('span'),m=document.createElement('span');t.className='t';m.className='m';
      t.textContent=r.name;
      m.textContent=Math.max(1,Math.round(r.text.length/1024))+' KB · '+r.anns.length+' chú thích · '+fmtDate(r[sortBy==='added'?'added':'opened'])+(r.pos>0.01?' · đọc '+Math.round(r.pos*100)+'%':'')+(r.src?' · từ '+hostOf(r.src):'');
      b.appendChild(t);b.appendChild(m);
      if(row.hit){var s=document.createElement('span'),k=document.createElement('b'),hh=row.hit;
        s.className='s';k.textContent=hh.m;
        s.appendChild(document.createTextNode((hh.pre?'…':'')+hh.a));s.appendChild(k);s.appendChild(document.createTextNode(hh.b+'…'));b.appendChild(s)}
      // các danh sách chứa tài liệu này (trừ danh sách đang xem)
      var inL=listsOf(r.id).filter(function(l){return l!==L});
      if(inL.length){var lst=document.createElement('span');lst.className='lst';
        inL.forEach(function(l){var i=document.createElement('i');i.style.setProperty('--lc',l.c);i.textContent=listLabel(l);lst.appendChild(i)});b.appendChild(lst)}
      b.addEventListener('click',function(){open(r)});
      var sv=document.createElement('button');sv.className='lsb';sv.textContent='🔖';sv.setAttribute('data-lm','');
      sv.title='Lưu vào danh sách / đánh dấu đã đọc';sv.setAttribute('aria-label','Danh sách của '+r.name);
      sv.addEventListener('click',function(){if(!lmenu.hidden){closeLMenu();return}openDocMenu(r,sv)});
      if(L){ // trong danh sách: "Bỏ" chỉ bỏ khỏi danh sách, không xóa tệp
        d.className='del';d.textContent='Bỏ';d.title='Bỏ khỏi danh sách "'+L.name+'" (tệp vẫn còn trong thư viện)';d.setAttribute('aria-label','Bỏ '+r.name+' khỏi danh sách');
        d.addEventListener('click',function(){inList(L,r.id,false);refreshLists();toast('Đã bỏ "'+r.name+'" khỏi "'+L.name+'"')});
      }else{
        d.className='del';d.textContent='Xóa';d.setAttribute('aria-label','Xóa '+r.name);
        d.addEventListener('click',function(){
          if(!confirm('Xóa "'+r.name+'" khỏi thư viện? Các chú thích cũng sẽ mất.'))return;
          deleteRecord(r);
          if(!cur)openLib();
          drawList();
        });
      }
      li.appendChild(b);li.appendChild(sv);li.appendChild(d);list.appendChild(li);
    });
  }
  /* Xóa hẳn một tài liệu: khỏi thư viện, khỏi tab, và ảnh kèm theo (nếu không tài liệu nào khác dùng) */
  function deleteRecord(r){
    records=records.filter(function(x){return x.id!==r.id});
    tx('readwrite',function(s){return s.delete(r.id)}).catch(function(){});
    if(r.bundle&&!records.some(function(x){return x.bundle===r.bundle}))dropBundle(r.bundle);
    lists.forEach(function(l){inList(l,r.id,false)});
    closeTab(r.id,true);
  }

  /* ---------- Nhiều tab tài liệu ---------- */
  var tabs=[],TAB_MAX=12;
  try{tabs=JSON.parse(lsGet('md-tabs')||'[]');if(!Array.isArray(tabs))tabs=[]}catch(e){tabs=[]}
  function saveTabs(){lsSet('md-tabs',JSON.stringify(tabs))}
  function recById(id){return records.find(function(r){return r.id===id})}
  function addTab(id){
    if(tabs.indexOf(id)<0){
      tabs.push(id);
      while(tabs.length>TAB_MAX){var k=tabs.findIndex(function(t){return t!==id});tabs.splice(k,1)} // bỏ tab cũ nhất
      saveTabs();
    }
    drawTabs();
  }
  function closeTab(id,removed){
    var i=tabs.indexOf(id);
    if(i>=0){tabs.splice(i,1);saveTabs()}
    if(cur&&cur.id===id){
      var next=recById(tabs[Math.min(i,tabs.length-1)]);
      if(next)open(next);else closeDoc();
    }
    drawTabs();
  }
  function stepTab(d){
    if(!cur||tabs.length<2)return;
    var i=tabs.indexOf(cur.id),n=recById(tabs[(i+d+tabs.length)%tabs.length]);
    if(n)open(n);
  }
  function drawTabs(){
    var el=$('tabs');
    tabs=tabs.filter(function(id){return !!recById(id)});
    el.innerHTML='';el.hidden=tabs.length<2;
    tabs.forEach(function(id){
      var r=recById(id),on=cur&&cur.id===id,t=document.createElement('div'),b=document.createElement('button'),x=document.createElement('button');
      t.className='tab'+(on?' on':'');
      b.className='tt';b.setAttribute('role','tab');b.setAttribute('aria-selected',String(!!on));
      b.textContent=r.name.replace(/\.(md|markdown|txt)$/i,'');b.title=r.name;
      b.addEventListener('click',function(){if(!on)open(r)});
      b.addEventListener('auxclick',function(e){if(e.button===1){e.preventDefault();closeTab(id)}});
      x.className='tx';x.innerHTML='&times;';x.setAttribute('aria-label','Đóng tab '+r.name);x.title='Đóng tab';
      x.addEventListener('click',function(e){e.stopPropagation();closeTab(id)});
      t.appendChild(b);t.appendChild(x);el.appendChild(t);
      if(on)setTimeout(function(){t.scrollIntoView({block:'nearest',inline:'nearest'})},0);
    });
  }

  /* =================== Danh sách (bộ sưu tập) ===================
     Mỗi danh sách: {id, name, c (màu), items:[mã tài liệu theo thứ tự]}. "Ghim" luôn có sẵn.
     Một tài liệu có thể nằm trong nhiều danh sách. Xóa danh sách không xóa tài liệu. */
  var LCOL=['#e3a008','#1f7ae0','#1a9e5c','#9b51e0','#e5484d','#0ea5a4','#d9480f','#6b7280'];
  var lists=[],curList=lsGet('md-curlist')||'',lmenu=$('lmenu');
  function loadLists(){
    var a=null;try{a=JSON.parse(lsGet('md-lists')||'null')}catch(e){}
    lists=(Array.isArray(a)?a:[]).filter(function(l){return l&&typeof l.id==='string'&&typeof l.name==='string'&&Array.isArray(l.items)});
    if(!lists.some(function(l){return l.id==='pin'}))lists.unshift({id:'pin',name:'Ghim',c:'#e3a008',items:[]});
    if(curList&&!listById(curList))curList='';
  }
  function saveLists(){lsSet('md-lists',JSON.stringify(lists))}
  function listById(id){return lists.find(function(l){return l.id===id})}
  function listLabel(l){return (l.id==='pin'?'⭐ ':'')+l.name}
  function listRecs(l){return l.items.map(recById).filter(Boolean)}
  function listsOf(id){return lists.filter(function(l){return l.items.indexOf(id)>=0})}
  function isDone(r){return !!r.done}
  function setCurList(id){curList=id||'';lsSet('md-curlist',curList);drawList()}
  function inList(l,id,on){
    var i=l.items.indexOf(id);
    if(on&&i<0)l.items.push(id);else if(!on&&i>=0)l.items.splice(i,1);else return false;
    saveLists();return true;
  }
  function newList(name){
    name=String(name||'').trim().slice(0,60);if(!name)return null;
    var ex=lists.find(function(l){return l.name.toLowerCase()===name.toLowerCase()});if(ex)return ex;
    var l={id:newId(),name:name,c:LCOL[lists.length%LCOL.length],items:[]};lists.push(l);saveLists();return l;
  }
  function askNewList(){var n=prompt('Tên danh sách mới (ví dụ: Học kỳ 1, Đồ án, Đọc sau):','');return n==null?null:newList(n)}
  function refreshLists(){drawList();syncSaveBtn()}
  function syncSaveBtn(){
    var b=$('saveBtn');b.hidden=!cur;
    if(cur){var n=listsOf(cur.id).length;b.setAttribute('aria-pressed',String(n>0));b.title=n?'Đang nằm trong '+n+' danh sách (phím B)':'Lưu vào danh sách (phím B)'}
  }
  /* Mở danh sách: "Đọc tiếp" = tài liệu đầu tiên chưa đọc xong */
  function readNext(l){
    var rs=listRecs(l);if(!rs.length){toast('Danh sách "'+l.name+'" chưa có tài liệu nào');return}
    var r=rs.find(function(x){return !isDone(x)});
    if(!r){toast('Bạn đã đọc xong cả danh sách "'+l.name+'" 🎉');r=rs[0]}
    open(r);
  }
  function openAll(l){
    var rs=listRecs(l);if(!rs.length){toast('Danh sách "'+l.name+'" chưa có tài liệu nào');return}
    var take=rs.slice(0,TAB_MAX);
    take.forEach(function(r){if(tabs.indexOf(r.id)<0)tabs.push(r.id)});
    while(tabs.length>TAB_MAX){var k=tabs.findIndex(function(t){return take.every(function(r){return r.id!==t})});if(k<0)break;tabs.splice(k,1)}
    saveTabs();
    open(take.find(function(x){return !isDone(x)})||take[0]);
    toast('Đã mở '+take.length+' tài liệu thành tab'+(rs.length>TAB_MAX?' (tối đa '+TAB_MAX+' tab)':''));
  }
  /* ---- Menu nổi: lưu tài liệu vào danh sách / quản lý một danh sách ---- */
  function placeMenu(anchor){
    lmenu.hidden=false;
    var r=anchor.getBoundingClientRect(),w=lmenu.offsetWidth,h=lmenu.offsetHeight;
    var top=r.bottom+6;if(top+h>innerHeight-8)top=Math.max(8,r.top-h-6);
    lmenu.style.top=top+'px';lmenu.style.left=Math.max(8,Math.min(innerWidth-w-8,r.left))+'px';
  }
  function closeLMenu(){lmenu.hidden=true;lmenu.innerHTML=''}
  function mBtn(txt,fn,cls){var b=document.createElement('button');b.type='button';b.textContent=txt;if(cls)b.className=cls;b.addEventListener('click',fn);lmenu.appendChild(b);return b}
  function openDocMenu(r,anchor){
    lmenu.innerHTML='';
    var h=document.createElement('h4');h.textContent='Lưu "'+r.name+'" vào:';lmenu.appendChild(h);
    lists.forEach(function(l){
      var lab=document.createElement('label'),cb=document.createElement('input'),dot=document.createElement('span'),t=document.createElement('span');
      cb.type='checkbox';cb.checked=l.items.indexOf(r.id)>=0;
      dot.className='dot';dot.style.setProperty('--lc',l.c);t.textContent=listLabel(l);
      cb.addEventListener('change',function(){inList(l,r.id,cb.checked);refreshLists();toast((cb.checked?'Đã thêm vào "':'Đã bỏ khỏi "')+l.name+'"')});
      lab.appendChild(cb);lab.appendChild(dot);lab.appendChild(t);lmenu.appendChild(lab);
    });
    var s=document.createElement('div');s.className='sep';lmenu.appendChild(s);
    mBtn('+ Tạo danh sách mới…',function(){var l=askNewList();if(!l)return;inList(l,r.id,true);refreshLists();openDocMenu(r,anchor);toast('Đã thêm vào "'+l.name+'"')});
    mBtn(isDone(r)?'Đánh dấu chưa đọc xong':'Đánh dấu đã đọc xong',function(){
      r.done=!isDone(r);tx('readwrite',function(s){return s.put(r)}).catch(function(){});closeLMenu();refreshLists();
    });
    placeMenu(anchor);
  }
  function openListMenu(l,anchor){
    lmenu.innerHTML='';
    var h=document.createElement('h4');h.textContent=listLabel(l);lmenu.appendChild(h);
    if(l.id!=='pin')mBtn('Đổi tên…',function(){
      var n=prompt('Tên mới cho danh sách:',l.name);if(n==null||!n.trim())return;
      l.name=n.trim().slice(0,60);saveLists();closeLMenu();refreshLists();
    });
    var cols=document.createElement('div');cols.className='cols';
    LCOL.forEach(function(c){var b=document.createElement('button');b.type='button';b.style.setProperty('--lc',c);b.setAttribute('aria-label','Màu '+c);
      b.setAttribute('aria-pressed',String(l.c===c));b.addEventListener('click',function(){l.c=c;saveLists();refreshLists();openListMenu(l,anchor)});cols.appendChild(b)});
    lmenu.appendChild(cols);
    if(l.items.length)mBtn('Đánh dấu cả danh sách là chưa đọc',function(){
      listRecs(l).forEach(function(r){if(r.done){r.done=false;tx('readwrite',function(s){return s.put(r)}).catch(function(){})}});closeLMenu();refreshLists();
    });
    if(l.id!=='pin'){var s=document.createElement('div');s.className='sep';lmenu.appendChild(s);
      mBtn('Xóa danh sách',function(){
        if(!confirm('Xóa danh sách "'+l.name+'"? Các tài liệu bên trong vẫn được giữ trong thư viện.'))return;
        lists=lists.filter(function(x){return x!==l});saveLists();if(curList===l.id)curList='';closeLMenu();setCurList(curList);
      },'rm')}
    placeMenu(anchor);
  }
  document.addEventListener('click',function(e){if(!lmenu.hidden&&!lmenu.contains(e.target)&&!(e.target.closest&&e.target.closest('[data-lm]')))closeLMenu()});
  addEventListener('resize',closeLMenu);
  $('saveBtn').setAttribute('data-lm','');
  $('saveBtn').addEventListener('click',function(){if(!cur)return;if(!lmenu.hidden){closeLMenu();return}openDocMenu(cur,this)});
  $('lhMore').setAttribute('data-lm','');
  $('lhMore').addEventListener('click',function(){var l=listById(curList);if(l)openListMenu(l,this)});
  $('lhNext').addEventListener('click',function(){var l=listById(curList);if(l)readNext(l)});
  $('lhAll').addEventListener('click',function(){var l=listById(curList);if(l)openAll(l)});

  /* ---- Kéo thả: kéo tài liệu thả vào một danh sách; trong danh sách thì kéo để đổi thứ tự ---- */
  var DT='text/upmd-id',dragId=null;
  function isOurDrag(e){return !!dragId||(e.dataTransfer&&Array.prototype.indexOf.call(e.dataTransfer.types||[],DT)>=0)}
  function makeDraggable(li,r){
    li.draggable=true;li.dataset.id=r.id;
    li.addEventListener('dragstart',function(e){dragId=r.id;e.dataTransfer.setData(DT,r.id);e.dataTransfer.setData('text/plain',r.name);e.dataTransfer.effectAllowed='copyMove';
      setTimeout(function(){li.classList.add('dragging')},0)});
    li.addEventListener('dragend',function(){dragId=null;li.classList.remove('dragging');
      list.querySelectorAll('.dropbefore,.dropafter').forEach(function(x){x.classList.remove('dropbefore','dropafter')});
      $('lchips').querySelectorAll('.dropok').forEach(function(x){x.classList.remove('dropok')})});
    if(!curList)return;
    li.addEventListener('dragover',function(e){
      if(!isOurDrag(e))return;e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='move';
      var rc=li.getBoundingClientRect(),after=e.clientY>rc.top+rc.height/2;
      li.classList.toggle('dropafter',after);li.classList.toggle('dropbefore',!after);
    });
    li.addEventListener('dragleave',function(){li.classList.remove('dropbefore','dropafter')});
    li.addEventListener('drop',function(e){
      if(!isOurDrag(e))return;e.preventDefault();e.stopPropagation();
      var l=listById(curList),id=dragId||e.dataTransfer.getData(DT),after=li.classList.contains('dropafter');
      li.classList.remove('dropbefore','dropafter');
      if(!l||!id||id===r.id)return;
      var from=l.items.indexOf(id);if(from>=0)l.items.splice(from,1);
      var to=l.items.indexOf(r.id);l.items.splice(after?to+1:to,0,id);
      saveLists();drawList();
    });
  }
  function chipDrop(btn,l){
    btn.addEventListener('dragover',function(e){if(!isOurDrag(e))return;e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='copy';btn.classList.add('dropok')});
    btn.addEventListener('dragleave',function(){btn.classList.remove('dropok')});
    btn.addEventListener('drop',function(e){
      if(!isOurDrag(e))return;e.preventDefault();e.stopPropagation();btn.classList.remove('dropok');
      var id=dragId||e.dataTransfer.getData(DT),r=recById(id);if(!r)return;
      var target=l||askNewList();if(!target)return;
      if(inList(target,id,true)){refreshLists();toast('Đã thêm "'+r.name+'" vào "'+target.name+'"')}
      else toast('"'+r.name+'" đã có trong "'+target.name+'"');
    });
  }
  function drawChips(){
    var el=$('lchips');el.innerHTML='';
    function chip(id,label,n,c,l){
      var b=document.createElement('button');b.type='button';b.className='lchip';b.setAttribute('role','tab');b.setAttribute('aria-selected',String(curList===id));
      if(c){var d=document.createElement('span');d.className='dot';d.style.setProperty('--lc',c);b.appendChild(d)}
      b.appendChild(document.createTextNode(label));
      var s=document.createElement('span');s.className='n';s.textContent=n;b.appendChild(s);
      b.title=l?'Bấm để xem danh sách, thả tài liệu vào đây để thêm':'Mọi tài liệu trong thư viện';
      b.addEventListener('click',function(){setCurList(id)});
      if(l)chipDrop(b,l);
      el.appendChild(b);
    }
    chip('','Tất cả',records.length,null,null);
    lists.forEach(function(l){chip(l.id,listLabel(l),listRecs(l).length,l.c,l)});
    var add=document.createElement('button');add.type='button';add.className='lchip add';add.textContent='+ Danh sách';add.title='Tạo danh sách mới (hoặc thả tài liệu vào đây)';
    add.addEventListener('click',function(){var l=askNewList();if(l)setCurList(l.id)});
    chipDrop(add,null);el.appendChild(add);
  }
  function progOf(l){var rs=listRecs(l),d=rs.filter(isDone).length;return {n:rs.length,d:d,p:rs.length?d/rs.length:0}}
  function drawLHead(){
    var l=listById(curList),h=$('lhead');
    h.hidden=!l;$('sort').disabled=!!l;
    if(!l)return;
    var g=progOf(l);h.style.setProperty('--lc',l.c);
    $('lhName').textContent=listLabel(l);
    $('lhProg').textContent=g.n?g.d+'/'+g.n+' đã đọc xong':'Chưa có tài liệu';
    $('lhBar').style.width=Math.round(g.p*100)+'%';
    $('lhNext').disabled=$('lhAll').disabled=!g.n;
  }
  /* Màn hình đầu: các danh sách để mở nhanh */
  function drawHome(){
    var el=$('homeLists');el.innerHTML='';
    var ls=lists.filter(function(l){return listRecs(l).length});
    el.hidden=!ls.length||!!cur;
    ls.forEach(function(l){
      var g=progOf(l),c=document.createElement('div'),b=document.createElement('b'),s=document.createElement('small'),bar=document.createElement('div'),i=document.createElement('i');
      c.className='hl';c.tabIndex=0;c.setAttribute('role','button');c.style.setProperty('--lc',l.c);
      b.textContent=listLabel(l);s.textContent=g.n+' tài liệu · '+g.d+' đã đọc xong';
      bar.className='lbar';i.style.width=Math.round(g.p*100)+'%';bar.appendChild(i);
      c.title='Đọc tiếp danh sách "'+l.name+'"';
      c.addEventListener('click',function(){readNext(l)});
      c.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();readNext(l)}});
      c.appendChild(b);c.appendChild(s);c.appendChild(bar);el.appendChild(c);
    });
  }
  loadLists();

  $('q').addEventListener('input',function(e){query=e.target.value;drawList()});
  $('sort').value=sortBy;
  $('sort').addEventListener('change',function(e){sortBy=e.target.value;lsSet('md-sort',sortBy);drawList()});

  /* ---------- Bảng bên ---------- */
  /* Màn hình rộng: mục lục + chú thích gắn cố định bên phải (giống trình đọc PDF).
     Màn hình hẹp: ngăn trượt phủ lên trang như cũ. */
  var DOCK_MIN=1100,dockPref=lsGet('md-dock')!=='0',dockW=Math.min(520,Math.max(220,+lsGet('md-dockw')||288));
  document.documentElement.style.setProperty('--dockW',dockW+'px');
  function scrim(on){$('scrim').classList.toggle('on',on)}
  function docked(){return document.body.classList.contains('dock')}
  function canDock(){return !!cur&&!showSource&&innerWidth>=DOCK_MIN&&!document.body.classList.contains('zen')}
  function syncTocBtn(){$('tocBtn').setAttribute('aria-expanded',String(docked()||$('toc').classList.contains('open')))}
  function updDock(){
    var on=canDock()&&dockPref,was=docked();
    document.body.classList.toggle('dock',on);
    if(on&&!was){
      if($('toc').classList.contains('open')){$('toc').classList.remove('open');if(!$('lib').classList.contains('open'))scrim(false)}
      setTab(lsGet('md-tab')||'toc');
    }
    $('closeToc').textContent=on?'Thu gọn':'Đóng';
    syncTocBtn();
    updLDock();
  }
  function setDock(on){dockPref=on;lsSet('md-dock',on?'1':'0');updDock()}

  /* Thư viện: màn hình rộng thì gắn cố định bên trái (giống mục lục), màn hình hẹp thì trượt ra như cũ */
  var libPref=lsGet('md-libdock')==='1',libW=Math.min(480,Math.max(220,+lsGet('md-libw')||288));
  document.documentElement.style.setProperty('--libW',libW+'px');
  function ldocked(){return document.body.classList.contains('ldock')}
  function canLDock(){return innerWidth>=DOCK_MIN&&!document.body.classList.contains('zen')}
  function syncLibBtn(){$('libBtn').setAttribute('aria-expanded',String(ldocked()||$('lib').classList.contains('open')))}
  function updLDock(){
    var on=canLDock()&&libPref,was=ldocked();
    document.body.classList.toggle('ldock',on);
    if(on&&!was&&$('lib').classList.contains('open')){$('lib').classList.remove('open');if(!$('toc').classList.contains('open'))scrim(false)}
    $('closeLib').textContent=on?'Thu gọn':'Đóng';
    syncLibBtn();layoutDocks();
  }
  function setLibDock(on){libPref=on;lsSet('md-libdock',on?'1':'0');updLDock()}
  /* Khóa kích thước: trang giữ đúng độ rộng đã chọn. Không đủ chỗ cho cả trang và cột bên thì
     cột bên phủ lên mép trang (lớp dockover) thay vì bóp trang nhỏ lại. */
  var wLocked=lsGet('md-lock')!=='0';
  function dockOverCheck(){
    var b=document.body,side=(ldocked()?libW+16:0)+(docked()?dockW+16:0),need=vw==='full'?0:+vw||0;
    b.classList.toggle('wlock',wLocked);
    b.classList.toggle('dockover',wLocked&&side>0&&need>0&&innerWidth-32-side<need);
  }
  function layoutDocks(){dockOverCheck();if(vw!=null)applyW(vw)}
  function openLib(){
    if(canLDock()){setLibDock(true);$('lib').classList.remove('open');return}
    $('toc').classList.remove('open');$('lib').classList.add('open');scrim(true);syncLibBtn();syncTocBtn()}
  function closeLib(){$('lib').classList.remove('open');$('toc').classList.remove('open');scrim(false);syncLibBtn();syncTocBtn();closeLMenu()}
  function setTab(t){
    var ann=t==='ann';
    $('tabToc').setAttribute('aria-selected',String(!ann));$('tabAnn').setAttribute('aria-selected',String(ann));
    $('tocList').hidden=ann;$('tocTools').hidden=ann;$('annBox').hidden=!ann; lsSet('md-tab',t);
    if(!ann)markToc(true);
  }
  function openSide(t){
    setTab(t||lsGet('md-tab')||'toc');
    if(canDock()){closeLib();if(!docked())setDock(true);return}
    $('lib').classList.remove('open');syncLibBtn();
    $('toc').classList.add('open');scrim(true);syncTocBtn();
  }
  function toggleSide(t){
    var curTab=$('tabAnn').getAttribute('aria-selected')==='true'?'ann':'toc';
    if(docked()){if(curTab===t)setDock(false);else setTab(t);return}
    var isOpen=$('toc').classList.contains('open');
    if(isOpen&&curTab===t)closeLib();else openSide(t);
  }
  $('libBtn').addEventListener('click',function(){if(ldocked())setLibDock(false);else if($('lib').classList.contains('open'))closeLib();else openLib()});
  $('closeLib').addEventListener('click',function(){if(ldocked())setLibDock(false);else closeLib()});
  $('scrim').addEventListener('click',closeLib);
  $('tocBtn').addEventListener('click',function(){if(docked())setDock(false);else if($('toc').classList.contains('open'))closeLib();else openSide()});
  $('closeToc').addEventListener('click',function(){if(docked())setDock(false);else closeLib()});
  addEventListener('resize',updDock);
  (function(){ // kéo mép trái của cột mục lục để đổi độ rộng
    var g=$('dgrip'),drag=false;
    g.addEventListener('pointerdown',function(e){e.preventDefault();g.setPointerCapture(e.pointerId);drag=true;g.classList.add('on');document.body.classList.add('dragging')});
    g.addEventListener('pointermove',function(e){
      if(!drag)return;
      dockW=Math.round(Math.min(520,Math.max(220,Math.min(innerWidth-520,innerWidth-e.clientX))));
      document.documentElement.style.setProperty('--dockW',dockW+'px');
    });
    function end(){if(!drag)return;drag=false;g.classList.remove('on');document.body.classList.remove('dragging');lsSet('md-dockw',String(dockW));layoutDocks()}
    g.addEventListener('pointerup',end);g.addEventListener('pointercancel',end);
    g.addEventListener('dblclick',function(){dockW=288;document.documentElement.style.setProperty('--dockW','288px');lsSet('md-dockw','288');layoutDocks()});
  })();
  (function(){ // kéo mép phải của cột thư viện để đổi độ rộng
    var g=$('lgrip'),drag=false;
    g.addEventListener('pointerdown',function(e){e.preventDefault();g.setPointerCapture(e.pointerId);drag=true;g.classList.add('on');document.body.classList.add('dragging')});
    g.addEventListener('pointermove',function(e){
      if(!drag)return;
      libW=Math.round(Math.min(480,Math.max(220,Math.min(innerWidth-520,e.clientX))));
      document.documentElement.style.setProperty('--libW',libW+'px');
    });
    function end(){if(!drag)return;drag=false;g.classList.remove('on');document.body.classList.remove('dragging');lsSet('md-libw',String(libW));layoutDocks()}
    g.addEventListener('pointerup',end);g.addEventListener('pointercancel',end);
    g.addEventListener('dblclick',function(){libW=288;document.documentElement.style.setProperty('--libW','288px');lsSet('md-libw','288');layoutDocks()});
  })();
  $('tabToc').addEventListener('click',function(){setTab('toc')});
  $('tabAnn').addEventListener('click',function(){setTab('ann')});

  /* ---------- Nhập tệp ---------- */
  $('file').addEventListener('change',function(e){if(e.target.files.length)openFiles(e.target.files);e.target.value=''});
  $('pick').addEventListener('click',function(){$('file').click()});
  view.addEventListener('click',function(){setMode(!showSource)});
  $('pasteBtn').addEventListener('click',function(){paste.style.display='block';paste.focus()});
  var pt;
  paste.addEventListener('input',function(){
    clearTimeout(pt);
    pt=setTimeout(function(){
      var text=paste.value; if(!text.trim())return;
      var old=records.find(function(x){return x.id==='paste'});
      var rec=old||newRec('Nội dung đã dán',text,'paste');
      if(old&&old.text!==text&&(old.anns.length||(old.lost||[]).length)){ensureAnchors(old);rec.rv=RV;rec.reanchor=true}
      rec.text=text; rec.h=null; open(rec);
    },500);
  });
  ['dragenter','dragover'].forEach(function(ev){window.addEventListener(ev,function(e){e.preventDefault();drop.classList.add('over')})});
  ['dragleave','drop'].forEach(function(ev){window.addEventListener(ev,function(e){e.preventDefault();drop.classList.remove('over')})});
  window.addEventListener('drop',function(e){
    var dt=e.dataTransfer;if(!dt)return;
    var dir=dt.items&&dt.items.length?entriesToFiles(dt.items):null; // phải đọc ngay trong sự kiện drop
    if(dir){toast('Đang đọc thư mục…');dir.then(openFiles);return}
    if(dt.files.length)openFiles(dt.files);
  });
  $('dirIn').addEventListener('change',function(e){if(e.target.files.length)openFiles(e.target.files);e.target.value=''});
  $('dirBtn').addEventListener('click',function(){$('dirIn').click()});
  $('libDir').addEventListener('click',function(){$('dirIn').click()});

  /* ---------- Giao diện sáng / tối ---------- */
  var themeT;
  $('theme').addEventListener('click',function(){
    var root=document.documentElement,c=root.getAttribute('data-theme');
    if(!c)c=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';
    var n=c==='dark'?'light':'dark';
    root.classList.add('theming'); clearTimeout(themeT); themeT=setTimeout(function(){root.classList.remove('theming')},450); // màu đổi dần
    root.setAttribute('data-theme',n);
    lsSet('md-theme',n); readStar();
    if(cur&&!showSource)fillMermaid(); // vẽ lại sơ đồ theo màu mới
  });
  (function(){var s=lsGet('md-theme');if(s)document.documentElement.setAttribute('data-theme',s)})();

  /* ---------- Nền sao động (chỉ chạy khi đang hiện và tab đang mở) ---------- */
  var cv=$('sky'),cx=cv.getContext('2d'),W=0,H=0,stars=[],shoot=null,starRGB='255,255,255',nextShoot=0,raf=0;
  var still=matchMedia('(prefers-reduced-motion: reduce)').matches;
  function readStar(){starRGB=getComputedStyle(document.documentElement).getPropertyValue('--star').trim()||'255,255,255';if(still||!raf)frame(performance.now())}
  function size(){
    var d=Math.min(devicePixelRatio||1,2);W=innerWidth;H=innerHeight;cv.width=W*d;cv.height=H*d;cx.setTransform(d,0,0,d,0,0);
    var n=Math.min(260,Math.round(W*H/5500));stars=[];
    for(var i=0;i<n;i++)stars.push({x:Math.random()*W,y:Math.random()*H,r:Math.random()*1.25+.25,p:Math.random()*6.28,s:Math.random()*1.6+.5,v:Math.random()*.12+.02});
    if(still||!raf)frame(0);
  }
  function frame(t){
    cx.clearRect(0,0,W,H);
    var k=starRGB!=='255,255,255'?.5:1,move=!still&&raf;
    for(var i=0;i<stars.length;i++){var s=stars[i];
      if(move){s.y-=s.v;s.x+=s.v*.35;if(s.y<-2){s.y=H+2;s.x=Math.random()*W}if(s.x>W+2)s.x=-2}
      var a=(.3+.7*(Math.sin(t*.001*s.s+s.p)+1)/2)*k;
      cx.fillStyle='rgba('+starRGB+','+a.toFixed(3)+')';cx.beginPath();cx.arc(s.x,s.y,s.r,0,6.283);cx.fill();
      if(s.r>1.15){cx.fillStyle='rgba('+starRGB+','+(a*.12).toFixed(3)+')';cx.beginPath();cx.arc(s.x,s.y,s.r*3.2,0,6.283);cx.fill()}
    }
    if(move){
      if(!shoot&&t>nextShoot){shoot={x:Math.random()*W*.8+W*.2,y:Math.random()*H*.35,vx:-7-Math.random()*4,vy:3+Math.random()*2,life:1};nextShoot=t+5000+Math.random()*9000}
      if(shoot){var g=cx.createLinearGradient(shoot.x,shoot.y,shoot.x-shoot.vx*9,shoot.y-shoot.vy*9);
        g.addColorStop(0,'rgba('+starRGB+','+(.9*shoot.life*k)+')');g.addColorStop(1,'rgba('+starRGB+',0)');
        cx.strokeStyle=g;cx.lineWidth=1.6;cx.beginPath();cx.moveTo(shoot.x,shoot.y);cx.lineTo(shoot.x-shoot.vx*9,shoot.y-shoot.vy*9);cx.stroke();
        shoot.x+=shoot.vx;shoot.y+=shoot.vy;shoot.life-=.014;if(shoot.life<=0)shoot=null}
    }
  }
  function loop(t){frame(t);raf=requestAnimationFrame(loop)}
  function startSky(){if(still||raf||!stT.checked||document.hidden)return;raf=requestAnimationFrame(loop)}
  function stopSky(){cancelAnimationFrame(raf);raf=0}
  if(lsGet('md-stars')==='0'){stT.checked=false;cv.style.display='none'}
  stT.addEventListener('change',function(){
    cv.style.display=stT.checked?'':'none';lsSet('md-stars',stT.checked?'1':'0');
    if(stT.checked){size();startSky()}else stopSky();
  });
  document.addEventListener('visibilitychange',function(){document.hidden?stopSky():startSky()});
  addEventListener('resize',size);size();readStar();startSky();
  if(matchMedia('(prefers-color-scheme: dark)').addEventListener)matchMedia('(prefers-color-scheme: dark)').addEventListener('change',function(){readStar();if(cur)fillMermaid()});

  /* ---------- Kích thước: thiết bị, kéo tay, cỡ chữ ---------- */
  var root=document.documentElement,sheet=$('sheet'),wr=$('wr'),badge=$('wbadge'),vw=768,pct=100,drag=null;
  function maxW(){return Math.max(320,innerWidth-32-(wLocked?0:(docked()?dockW+16:0)+(ldocked()?libW+16:0)))}
  function applyW(v,persist){
    vw=v; root.style.setProperty('--w',v==='full'?'100%':v+'px');
    dockOverCheck(); // khóa kích thước: quyết định cột bên đẩy trang hay phủ lên mép trang
    var cw=sheet.offsetWidth; $('wv').textContent=cw+'px';
    wr.max=Math.min(1600,maxW()); wr.value=Math.min(Math.max(cw,320),+wr.max);
    vp.querySelectorAll('[data-w]').forEach(function(b){b.setAttribute('aria-pressed',String(String(v)===b.dataset.w))});
    if(persist)lsSet('md-w',String(v));
  }
  function applyFs(p,persist){
    pct=Math.min(160,Math.max(70,p)); root.style.setProperty('--fs',pct/100); $('fv').textContent=pct+'%';
    if(persist)lsSet('md-fs',String(pct));
  }
  var sw0=lsGet('md-w'); applyW(sw0==='full'?'full':(+sw0>=320?+sw0:768)); applyFs(+lsGet('md-fs')||100);
  vp.querySelectorAll('[data-w]').forEach(function(b){b.addEventListener('click',function(){var w=b.dataset.w;applyW(w==='full'?'full':+w,true)})});
  wr.addEventListener('input',function(){applyW(+wr.value,true)});
  $('fm').addEventListener('click',function(){applyFs(pct-10,true)});
  $('fp').addEventListener('click',function(){applyFs(pct+10,true)});
  $('rs').addEventListener('click',function(){applyW(768,true);applyFs(100,true)});
  addEventListener('resize',function(){applyW(vw)});
  $('wLock').checked=wLocked;
  $('wLock').addEventListener('change',function(){
    wLocked=this.checked;lsSet('md-lock',wLocked?'1':'0');layoutDocks();
    toast(wLocked?'Đã khóa: trang luôn giữ độ rộng '+(vw==='full'?'toàn màn hình':vw+'px'):'Đã mở khóa: có thể kéo mép trang để đổi độ rộng');
  });
  updLDock(); // thư viện gắn bên trái nếu lần trước đang mở
  sheet.querySelectorAll('.grip').forEach(function(g){
    g.addEventListener('pointerdown',function(e){
      e.preventDefault(); g.setPointerCapture(e.pointerId);
      drag={x:e.clientX,w:sheet.offsetWidth,s:g.dataset.s,g:g}; g.classList.add('on'); badge.hidden=false; document.body.style.userSelect='none';
    });
    g.addEventListener('pointermove',function(e){
      if(!drag)return;
      var dx=(e.clientX-drag.x)*(drag.s==='r'?1:-1)*2, w=Math.round(Math.min(maxW(),Math.max(320,drag.w+dx)));
      applyW(w); badge.textContent=w+' px';
    });
    function end(){if(!drag)return; drag.g.classList.remove('on'); lsSet('md-w',String(vw)); drag=null; badge.hidden=true; document.body.style.userSelect=''}
    g.addEventListener('pointerup',end); g.addEventListener('pointercancel',end);
    g.addEventListener('dblclick',function(){applyW(768,true)});
  });
  $('vpBtn').addEventListener('click',function(e){e.stopPropagation();var o=vp.hidden;vp.hidden=!o;this.setAttribute('aria-expanded',String(o));if(o)closeEx()});
  document.addEventListener('click',function(e){if(!vp.hidden&&!vp.contains(e.target)){vp.hidden=true;$('vpBtn').setAttribute('aria-expanded','false')}});

  /* ---------- Hình nền: màu/gradient có sẵn hoặc ảnh tự tải lên ---------- */
  var PRE=[['Mặc định',null,null],['Đêm','#080d1a','#14211f'],['Hoàng hôn','#ffd9c0','#e8a0bf'],['Biển','#cfe9f5','#7fb8cf'],
           ['Tím','#2a1b4d','#5b3a8c'],['Giấy','#f6f1e7','#e6dcc6'],['Rừng','#d6e8d0','#7fae8c'],['Than','#121212','#2a2a2a']];
  var swEl=$('sw');
  function setBgCss(a,b,img){
    var st=root.style;
    ['--bg1','--bg2','--bgi'].forEach(function(p){st.removeProperty(p)});
    if(a){st.setProperty('--bg1',a);st.setProperty('--bg2',b)}
    if(img)st.setProperty('--bgi','url("'+img+'")');
  }
  function markBg(k){
    swEl.querySelectorAll('button').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.k===k))});
    $('bgRm').disabled=k!=='img';
  }
  function usePre(i,persist){var p=PRE[i];setBgCss(p[1],p[2]);markBg('p'+i);if(persist)lsSet('md-bg','p'+i)}
  function useImg(url,persist){setBgCss(null,null,url);markBg('img');if(persist)lsSet('md-bg','img')}
  PRE.forEach(function(p,i){
    var b=document.createElement('button');b.dataset.k='p'+i;b.title=p[0];b.setAttribute('aria-label','Nền '+p[0]);
    b.setAttribute('aria-pressed','false');
    b.style.background='linear-gradient(135deg,'+(p[1]||'#f5f5f5')+','+(p[2]||'#1c1c1c')+')';
    b.addEventListener('click',function(){usePre(i,true)});swEl.appendChild(b);
  });
  $('bgUp').addEventListener('click',function(){$('bgfile').click()});
  $('bgfile').addEventListener('change',function(e){
    var f=e.target.files[0];e.target.value='';if(!f)return;
    if(!/^image\//.test(f.type)){toast('Hãy chọn một tệp ảnh');return}
    var u=URL.createObjectURL(f),im=new Image();
    im.onload=function(){ // thu nhỏ còn tối đa 1920px để lưu gọn trong trình duyệt
      var k=Math.min(1,1920/Math.max(im.width,im.height)),c=document.createElement('canvas');
      c.width=Math.round(im.width*k);c.height=Math.round(im.height*k);
      c.getContext('2d').drawImage(im,0,0,c.width,c.height);URL.revokeObjectURL(u);
      var d=c.toDataURL('image/jpeg',.82);useImg(d,true);
      tx('readwrite',function(s){return s.put(d,'bg')},'prefs').catch(function(){toast('Không lưu được ảnh nền, ảnh sẽ mất khi tải lại trang')});
    };
    im.onerror=function(){URL.revokeObjectURL(u);toast('Không đọc được ảnh này')};
    im.src=u;
  });
  $('bgRm').addEventListener('click',function(){
    tx('readwrite',function(s){return s.delete('bg')},'prefs').catch(function(){});usePre(0,true);
  });
  var bk=lsGet('md-bg')||'p0';
  if(bk==='img'){
    markBg('img');
    tx('readonly',function(s){return s.get('bg')},'prefs').then(function(d){if(d)useImg(d);else usePre(0,true)}).catch(function(){usePre(0)});
  }else usePre(Math.min(+bk.slice(1)||0,PRE.length-1));

  /* ---------- Mục lục + nhớ vị trí đọc ---------- */
  var heads=[],restoring=false,userMoved=false,posT,tick=false;
  function maxScroll(){return Math.max(0,document.documentElement.scrollHeight-innerHeight)}
  function updProg(){
    var m=maxScroll(),f=m>0?Math.min(1,Math.max(0,scrollY/m)):0;
    $('prog').style.width=(cur&&!showSource?f*100:0)+'%';return f;
  }
  /* Tên mục dạng không dấu (dùng làm id và trong link): "Cài đặt nhanh" -> "cai-dat-nhanh" */
  function slugify(t,used){
    var s=foldMap(t).s.replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,60)||'muc',b=s,i=2;
    while(used[s])s=b+'-'+(i++);
    used[s]=1;return s;
  }
  var headIdx=-1;
  function headLevelBase(){return Math.min.apply(null,heads.map(function(h){return +h.tagName.charAt(1)}))}
  function goHead(h,smooth){
    if(!h)return;
    reveal(h);
    h.scrollIntoView({behavior:smooth===false?'auto':'smooth',block:'start'});
    if(h.dataset.slug)setHash(h.dataset.slug);
  }

  /* ---------- Thu gọn / mở rộng từng mục ----------
     Chỉ ẩn bằng CSS (lớp .fh), không đụng tới chữ nên vị trí chú thích không đổi.
     Trạng thái lưu theo tên mục trong cur.folds. */
  var IC_CHEV='<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>';
  function hLevel(h){return +h.tagName.charAt(1)}
  function isHead(el){return /^H[1-4]$/.test(el.tagName)}
  function isFolded(h){return !!(cur&&cur.folds&&h.dataset.slug&&cur.folds.indexOf(h.dataset.slug)>=0)}
  function hidden(el){return !!el.closest('.fh')}
  function saveQuiet(){if(cur)tx('readwrite',function(s){return s.put(cur)}).catch(function(){})}
  function addFolds(){
    heads.forEach(function(h){
      if(h.parentNode!==doc)return; // tiêu đề nằm trong trích dẫn / danh sách: không thu gọn
      var b=document.createElement('button');b.type='button';b.className='hfold';b.setAttribute('data-noann','');
      b.innerHTML=IC_CHEV;
      b.addEventListener('click',function(e){e.stopPropagation();toggleFold(h)});
      h.insertBefore(b,h.firstChild);
    });
  }
  function applyFolds(){
    var stack=[],kids=doc.children,i,el,hid;
    function anyFold(){for(var k=0;k<stack.length;k++)if(stack[k].f)return true;return false}
    for(i=0;i<kids.length;i++){
      el=kids[i];
      if(isHead(el)){
        var lv=hLevel(el);while(stack.length&&stack[stack.length-1].l>=lv)stack.pop();
        hid=anyFold();var f=isFolded(el);
        el.classList.toggle('folded',f);stack.push({l:lv,f:f});
        var b=el.querySelector('.hfold');
        if(b){var lb=f?'Mở rộng mục':'Thu gọn mục';b.setAttribute('aria-expanded',String(!f));b.setAttribute('aria-label',lb);b.title=lb}
        if(f){ // đếm số khối đang ẩn để hiện bên cạnh tiêu đề
          var n=0,x=el.nextElementSibling;
          while(x&&!(isHead(x)&&hLevel(x)<=lv)){n++;x=x.nextElementSibling}
          el.dataset.n=n+' khối đã ẩn';
        }else delete el.dataset.n;
      }else hid=anyFold();
      el.classList.toggle('fh',hid);
    }
    var as=$('tocList').querySelectorAll('a');
    heads.forEach(function(h,k){if(as[k]){as[k].classList.toggle('infold',hidden(h));as[k].classList.toggle('isfold',h.classList.contains('folded'))}});
    markToc(true);
  }
  function toggleFold(h){
    if(!cur)return;
    var s=h.dataset.slug;cur.folds=cur.folds||[];
    var i=cur.folds.indexOf(s);if(i>=0)cur.folds.splice(i,1);else cur.folds.push(s);
    applyFolds();saveQuiet();
  }
  function setAllFolds(on){
    if(!cur)return;
    cur.folds=on?heads.filter(function(h){return h.parentNode===doc}).map(function(h){return h.dataset.slug}):[];
    applyFolds();saveQuiet();
    if(on){var f=heads.find(function(h){return !hidden(h)});if(f)f.scrollIntoView({block:'start'})}
  }
  /* Mở các mục đang che phần tử node (khi nhảy tới kết quả tìm kiếm, chú thích, mục…) */
  function reveal(node){
    if(!cur||!cur.folds||!cur.folds.length||!node)return false;
    var el=node.nodeType===1?node:node.parentNode;
    while(el&&el.parentNode!==doc)el=el.parentNode;
    if(!el)return false;
    var min=isHead(el)?hLevel(el):99,p=el.previousElementSibling,changed=false;
    while(p&&min>1){
      if(isHead(p)){var lv=hLevel(p);
        if(lv<min){min=lv;if(isFolded(p)){cur.folds.splice(cur.folds.indexOf(p.dataset.slug),1);changed=true}}}
      p=p.previousElementSibling;
    }
    if(changed){applyFolds();saveQuiet()}
    return changed;
  }
  $('foldAll').addEventListener('click',function(){setAllFolds(true)});
  $('unfoldAll').addEventListener('click',function(){setAllFolds(false)});
  function buildToc(){
    heads=Array.prototype.slice.call(doc.querySelectorAll('h1,h2,h3,h4'));
    var ul=$('tocList'),used={};ul.innerHTML='';headIdx=-1;
    if(!heads.length){var e=document.createElement('li');e.className='empty';e.textContent='Tài liệu này không có tiêu đề.';ul.appendChild(e);updStatus();return}
    var base=headLevelBase();
    heads.forEach(function(h,i){
      var sl=slugify(h.textContent,used); h.id='h-'+sl; h.dataset.slug=sl;
      var li=document.createElement('li'),a=document.createElement('a');
      a.href='#h-'+sl;a.className='l'+(+h.tagName.charAt(1)-base+1);a.textContent=h.textContent.trim();a.dataset.i=i;
      a.addEventListener('click',function(e){e.preventDefault();goHead(h);if(!docked()&&innerWidth<900)closeLib()});
      li.appendChild(a);ul.appendChild(li);
    });
    markToc(true);
  }
  /* Tô mục đang đọc và cuộn danh sách mục lục theo (chỉ cuộn khung mục lục, không đụng tới trang) */
  function markToc(force){
    if(!heads.length){updStatus();return}
    var idx=0,i;
    for(i=0;i<heads.length;i++){if(hidden(heads[i]))continue;if(heads[i].getBoundingClientRect().top<=110)idx=i;else break}
    if(idx===headIdx&&!force){updStatus();return}
    headIdx=idx;
    var l=$('tocList'),as=l.querySelectorAll('a');
    as.forEach(function(a){a.classList.toggle('on',+a.dataset.i===idx)});
    var a=as[idx];
    if(a&&(docked()||$('toc').classList.contains('open'))&&!l.hidden){
      var top=a.offsetTop-l.offsetTop,bot=top+a.offsetHeight,y=l.scrollTop;
      if(top<y+24)l.scrollTo({top:Math.max(0,top-l.clientHeight/3),behavior:'smooth'});
      else if(bot>y+l.clientHeight-24)l.scrollTo({top:bot-l.clientHeight*2/3,behavior:'smooth'});
    }
    updStatus();
  }
  function restorePos(rec,slug){
    var hEl=slug&&doc.querySelector('#h-'+(window.CSS&&CSS.escape?CSS.escape(slug):slug));
    if(hEl){ // mở từ link tới mục: nhảy thẳng tới mục đó
      userMoved=false;restoring=true;goHead(hEl,false);
      setTimeout(function(){if(cur===rec&&!userMoved)hEl.scrollIntoView({block:'start'});restoring=false;updProg();markToc(true)},400);
      toast('Đi tới mục: '+hEl.textContent.trim());return;
    }
    if(slug)toast('Không tìm thấy mục này trong tài liệu');
    var f=rec.pos||0;userMoved=false;window.scrollTo(0,0);
    function go(){restoring=true;window.scrollTo(0,f*maxScroll());setTimeout(function(){restoring=false;updProg();markToc()},80)}
    if(f>0.01){go();setTimeout(function(){if(cur===rec&&!userMoved)go()},400);
      toast('Tiếp tục từ vị trí đã đọc ('+Math.round(f*100)+'%)')}
    updProg();
  }
  function savePos(){
    if(!cur||showSource||restoring)return;
    var f=updProg();cur.pos=f>0.98?0:+f.toFixed(4); // đọc xong thì lần sau mở lại từ đầu
    if(f>0.98&&!cur.done&&maxScroll()>innerHeight*.5){cur.done=true;drawList()} // cuộn tới cuối: đánh dấu đã đọc xong (cho tiến độ danh sách)
    tx('readwrite',function(s){return s.put(cur)}).catch(function(){});
  }
  ['wheel','touchstart','keydown','mousedown'].forEach(function(ev){window.addEventListener(ev,function(){userMoved=true},{passive:true})});
  window.addEventListener('scroll',function(){
    if(editId)hideTb();
    if(!cur||showSource)return;
    if(!tick){tick=true;requestAnimationFrame(function(){
      tick=false;updProg();markToc();
      if(pend&&tb.style.display==='flex'){var s=getSelection();if(s.rangeCount&&!s.isCollapsed)placeTb(s.getRangeAt(0).getBoundingClientRect())}
      if(snId){var el=annEl(snId);if(el)placeNote(el.getBoundingClientRect())}
    })}
    if(restoring)return;
    clearTimeout(posT);posT=setTimeout(savePos,600);
  },{passive:true});
  document.addEventListener('visibilitychange',function(){if(document.visibilityState==='hidden'){clearTimeout(posT);savePos()}});

  /* ---------- Sao lưu / khôi phục thư viện ---------- */
  $('bkOut').addEventListener('click',function(){
    if(!records.length){toast('Thư viện đang trống, chưa có gì để sao lưu');return}
    var json=JSON.stringify({app:'mdviewer',version:2,exported:Date.now(),files:records.map(function(r){
      return {id:r.id,name:r.name,text:r.text,added:r.added,opened:r.opened,anns:r.anns,lost:r.lost||[],rv:r.rv||1,plen:r.plen||0,pos:r.pos||0,src:r.src||'',folds:r.folds||[],done:!!r.done}}),
      lists:lists.map(function(l){return {id:l.id,name:l.name,c:l.c,items:l.items.slice()}})});
    downloadText('thu-vien-markdown-'+stamp()+'.json',json,'application/json','Đã sao lưu '+records.length+' tệp kèm chú thích và danh sách');
  });
  $('bkIn').addEventListener('click',function(){$('bkfile').click()});
  $('bkfile').addEventListener('change',function(e){
    var f=e.target.files[0];e.target.value='';if(!f)return;
    var r=new FileReader();
    r.onload=function(){
      var d;try{d=JSON.parse(String(r.result))}catch(x){}
      if(!d||d.app!=='mdviewer'||!Array.isArray(d.files)){toast('Đây không phải tệp sao lưu của trình xem này');return}
      var add=0,merged=0,skip=0,puts=[],idMap={}; // idMap: mã trong bản sao lưu -> mã trong thư viện này
      function key(a){return a.s+'-'+a.e+'-'+a.t+'-'+(a.c||'')}
      d.files.forEach(function(x){
        if(!x||typeof x.text!=='string'||typeof x.name!=='string')return;
        var h=hash(norm(x.text)),dup=records.find(function(y){return hOf(y)===h});
        if(dup){if(typeof x.id==='string')idMap[x.id]=dup.id;if(x.done&&!dup.done){dup.done=true;if(puts.indexOf(dup)<0)puts.push(dup)}}
        function clean(arr){
          return (Array.isArray(arr)?arr:[]).filter(function(a){return a&&typeof a.s==='number'&&typeof a.e==='number'&&a.e>a.s&&(a.t==='hl'||a.t==='ul'||a.t==='nt')})
            .map(function(a){
              a.id=newId();
              if(a.t==='hl'&&'ygbp'.indexOf(a.c)<0)a.c='y';
              if(typeof a.txt!=='string')delete a.txt;
              if(typeof a.q!=='string'){delete a.q;delete a.pre;delete a.suf}
              return a;
            });
        }
        // đưa chú thích trong bản sao lưu về cách dựng hiện tại trước khi gộp
        var np=plainOf(render(x.text));
        var tmp={text:x.text,anns:clean(x.anns),lost:clean(x.lost).filter(function(a){return typeof a.q==='string'}),rv:+x.rv||1,plen:+x.plen||0};
        upgrade(tmp,np);
        var anns=tmp.anns;
        if(dup){ // trùng nội dung: chỉ gộp thêm chú thích chưa có
          if(upgrade(dup,np))puts.push(dup);
          var have={},n=0;dup.anns.forEach(function(a){have[key(a)]=a});
          anns.forEach(function(a){
            var o=have[key(a)];
            if(!o){have[key(a)]=a;dup.anns.push(a);n++}
            else if(a.txt&&!o.txt){o.txt=a.txt;n++} // bản cũ thiếu ghi chú thì bổ sung
          });
          if(n){merged++;if(puts.indexOf(dup)<0)puts.push(dup)}else skip++;
          return;
        }
        var nm=records.some(function(y){return y.name===x.name})?uniqueName(x.name):x.name;
        var rec=newRec(nm,x.text);rec.h=h;rec.anns=anns;rec.lost=tmp.lost;rec.rv=RV;rec.plen=np.length;rec.pos=+x.pos||0;
        if(typeof x.src==='string'&&/^https?:\/\//i.test(x.src))rec.src=x.src;
        if(Array.isArray(x.folds))rec.folds=x.folds.filter(function(s){return typeof s==='string'});
        rec.added=+x.added||rec.added;rec.opened=+x.opened||rec.opened;rec.done=!!x.done;
        if(typeof x.id==='string')idMap[x.id]=rec.id;
        records.push(rec);puts.push(rec);add++;
      });
      // danh sách: gộp theo tên (Ghim gộp vào Ghim), giữ thứ tự, đổi mã tài liệu sang mã trong thư viện này
      var lAdd=0;
      (Array.isArray(d.lists)?d.lists:[]).forEach(function(bl){
        if(!bl||typeof bl.name!=='string'||!Array.isArray(bl.items))return;
        var l=bl.id==='pin'?listById('pin'):lists.find(function(x){return x.name.toLowerCase()===bl.name.trim().toLowerCase()});
        if(!l){l=newList(bl.name);if(!l)return;if(typeof bl.c==='string'&&LCOL.indexOf(bl.c)>=0)l.c=bl.c;lAdd++}
        bl.items.forEach(function(id){var m=idMap[id];if(m&&l.items.indexOf(m)<0)l.items.push(m)});
      });
      saveLists();
      if(puts.length)tx('readwrite',function(s){puts.forEach(function(p){s.put(p)})}).catch(function(){toast('Một số tệp chưa lưu được vào trình duyệt')});
      if(cur&&puts.indexOf(cur)>=0)paint();
      drawList();
      toast('Khôi phục xong: thêm '+add+' tệp, gộp chú thích vào '+merged+' tệp, bỏ qua '+skip+' tệp đã có'+(lAdd?', thêm '+lAdd+' danh sách':''));
    };
    r.onerror=function(){toast('Không đọc được tệp sao lưu')};
    r.readAsText(f,'utf-8');
  });

  /* ---------- Đọc thành tiếng (Web Speech API) ---------- */
  var ttsVI=/[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệịỉọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;
  function ttsSupported(){return 'speechSynthesis' in window&&'SpeechSynthesisUtterance' in window}
  /* Thứ tự đọc: tiêu đề, đoạn, mục danh sách, trích dẫn, dòng bảng. Bỏ qua code. */
  function ttsBlocks(){
    var out=[];
    doc.querySelectorAll('h1,h2,h3,h4,p,li,blockquote,tr').forEach(function(el){
      if(el.closest('pre,.cbh,.mmd,.fh'))return; // bỏ qua code, sơ đồ và mục đang thu gọn
      if(el.tagName==='BLOCKQUOTE'&&el.querySelector('p,li'))return;
      if(el.tagName==='LI'&&el.querySelector(':scope > p'))return;
      out.push(el);
    });
    return out;
  }
  function ttsText(el){
    var c=el.cloneNode(true);
    c.querySelectorAll('ul,ol,pre,.cbh,input,.mmd,.fnref,.fnback,.hfold,.hlink').forEach(function(x){x.remove()});
    c.querySelectorAll('.math').forEach(function(x){x.replaceWith(' (công thức) ')});
    var t=c.tagName==='TR'
      ?Array.prototype.map.call(c.children,function(x){return x.textContent.trim()}).join(', ')
      :c.textContent;
    return t.replace(/\s+/g,' ').trim();
  }
  /* Cắt câu dài thành đoạn <= ~180 ký tự để trình duyệt không ngắt giữa chừng */
  function ttsChunk(t){
    var parts=t.replace(/([.!?…;:])\s+/g,'$1\u0001').split('\u0001'),out=[],buf='';
    parts.forEach(function(x){
      while(x.length>200){
        var j=x.lastIndexOf(' ',200); if(j<50)j=200;
        if(buf){out.push(buf);buf=''}
        out.push(x.slice(0,j)); x=x.slice(j).trim();
      }
      if(buf&&(buf+' '+x).length>180){out.push(buf);buf=x}else buf=buf?buf+' '+x:x;
    });
    if(buf)out.push(buf);
    return out.map(function(s){return s.trim()}).filter(Boolean);
  }
  function ttsMark(el){
    doc.querySelectorAll('.speaking').forEach(function(x){x.classList.remove('speaking')});
    if(el)el.classList.add('speaking');
  }
  function ttsVisIdx(){
    var bl=ttsBlocks();
    for(var i=0;i<bl.length;i++){if(bl[i].getBoundingClientRect().bottom>110)return i}
    return 0;
  }
  /* ---- Chọn giọng ----
     1) Chấm điểm giọng: ưu tiên giọng AI tự nhiên (Natural/Online: HoaiMy, NamMinh của Edge),
        rồi Linh (Apple), Google, cuối cùng mới tới giọng cũ của hệ điều hành.
     2) Ngôn ngữ đọc xét theo CẢ tài liệu: tài liệu tiếng Việt thì câu không dấu vẫn đọc giọng Việt,
        chỉ câu rõ ràng là tiếng Anh mới chuyển sang giọng Anh. */
  var ttsDocLang='vi',ttsBad={},ttsWarned=false;
  var EN_WORDS=/\b(the|and|is|are|of|to|with|for|this|that|you|your|it|in|on|be|can|will|not|or|from|by|an|as|at|we|use|using)\b/gi;
  function ttsLangOf(text){ // 'vi' hoặc 'en' cho cả tài liệu
    var w=text.slice(0,20000).split(/\s+/).filter(function(x){return /[a-zà-ỹđ]/i.test(x)});
    if(!w.length)return 'vi';
    var vi=w.filter(function(x){return ttsVI.test(x)}).length;
    return vi/w.length>0.12?'vi':'en';
  }
  function ttsLangFor(txt){ // ngôn ngữ cho một đoạn đọc
    if(ttsVI.test(txt))return 'vi';
    if(ttsDocLang!=='vi')return 'en';
    var words=txt.split(/\s+/).length,en=(txt.match(EN_WORDS)||[]).length;
    return words>=4&&en/words>0.2?'en':'vi'; // câu không dấu trong tài liệu Việt: chỉ coi là tiếng Anh khi có nhiều từ tiếng Anh
  }
  function isLang(v,l){return String(v.lang||'').toLowerCase().replace('_','-').indexOf(l)===0}
  function voiceScore(v){
    var n=v.name||'',s=10;
    if(/natural|neural|online|enhanced|premium|nâng cao|wavenet/i.test(n))s+=50;
    if(/hoaimy|hoài my|namminh|nam minh/i.test(n))s+=20;
    if(/\blinh\b/i.test(n))s+=15;
    if(/google/i.test(n))s+=12;
    if(/microsoft an\b|\ban -/i.test(n))s-=3; // giọng cũ của Windows, nghe như máy
    if(v.localService===false)s+=2;
    return s;
  }
  function isNatural(v){return /natural|neural|online|enhanced|premium|nâng cao|wavenet/i.test(v.name||'')}
  function bestVoice(l,skipBad){
    var best=null,bs=-1;
    speechSynthesis.getVoices().forEach(function(v){
      if(!isLang(v,l)||(skipBad&&ttsBad[v.voiceURI]))return;
      var s=voiceScore(v);if(s>bs){bs=s;best=v}
    });
    return best;
  }
  function viVoices(){return speechSynthesis.getVoices().filter(function(v){return isLang(v,'vi')})}
  function ttsVoiceFor(text){
    var vs=speechSynthesis.getVoices(),pick=$('ttVoice').value,i;
    if(pick&&!ttsBad[pick]){for(i=0;i<vs.length;i++)if(vs[i].voiceURI===pick)return vs[i]}
    return bestVoice(ttsLangFor(text),true);
  }
  function shortName(v){
    return (v.name||'').replace(/^Microsoft\s+/i,'').replace(/\s*-\s*(Vietnamese|English).*$/i,'').replace(/\s*\((Vietnam|Viet Nam)\)/i,'').trim()||v.name;
  }
  /* Hiện giọng đang đọc trên thanh đọc; cảnh báo khi đọc tiếng Việt bằng giọng nước ngoài */
  function ttsShowVoice(v,lang){
    var el=$('ttNow');el.textContent='';el.classList.remove('warn');
    if(!v){el.textContent=lang==='vi'?'Không có giọng Việt':'Giọng mặc định';if(lang==='vi')el.classList.add('warn');return}
    var foreign=lang==='vi'&&!isLang(v,'vi');
    el.textContent=(isNatural(v)&&isLang(v,'vi')?'★ ':'')+shortName(v)+(foreign?' · giọng nước ngoài':'');
    el.title='Đang đọc bằng: '+v.name+' ('+v.lang+')'+(v.localService===false?' · giọng trực tuyến, cần mạng':'');
    if(foreign)el.classList.add('warn');
  }
  function ttsHalt(){try{speechSynthesis.resume();speechSynthesis.cancel()}catch(e){}}
  function ttsSetPlay(){$('ttPlay').textContent=ttsPaused?'Tiếp tục':'Tạm dừng'}
  function ttsRead(i,g){
    if(g!==ttsGen)return;
    var bl=ttsBlocks();
    if(i>=bl.length){ttsStop();toast('Đã đọc xong');return}
    var t=ttsText(bl[i]);
    if(!t){ttsRead(i+1,g);return}
    ttsIdx=i; ttsMark(bl[i]);
    var r=bl[i].getBoundingClientRect();
    if(r.top<90||r.bottom>innerHeight-140)bl[i].scrollIntoView({block:'center',behavior:'smooth'});
    var parts=ttsChunk(t),k=0,rate=+$('ttRate').value||1;
    (function next(){
      if(g!==ttsGen)return;
      if(k>=parts.length){ttsRead(i+1,g);return}
      var txt=parts[k++],lang=ttsLangFor(txt),u=new SpeechSynthesisUtterance(txt),v=ttsVoiceFor(txt);
      if(v){u.voice=v;u.lang=v.lang}else u.lang=lang==='vi'?'vi-VN':'en-US';
      u.rate=rate;
      ttsShowVoice(v,lang);
      u.onend=next;
      u.onerror=function(e){
        if(g!==ttsGen)return;
        var er=e&&e.error;
        if(er==='interrupted'||er==='canceled')return;
        if(er==='not-allowed'){ttsStop();toast('Trình duyệt chặn việc đọc, hãy bấm nút "Đọc" lại');return}
        // giọng trực tuyến lỗi (thường do mất mạng): đánh dấu hỏng rồi đọc lại câu này bằng giọng khác
        if(v&&!ttsBad[v.voiceURI]&&(v.localService===false||er==='synthesis-failed'||er==='network'||er==='voice-unavailable')){
          ttsBad[v.voiceURI]=1;
          var alt=bestVoice(lang,true);
          if(alt){toast('Giọng "'+shortName(v)+'" đang lỗi (có thể do mất mạng), chuyển sang "'+shortName(alt)+'"');k--;next();return}
        }
        next();
      };
      ttsU=u; // giữ tham chiếu để trình duyệt không thu gom giữa chừng
      speechSynthesis.speak(u);
    })();
  }
  /* Danh sách giọng có thể nạp chậm (Chrome, Edge): chờ tối đa ~1,2 giây */
  function withVoices(cb){
    if(speechSynthesis.getVoices().length)return cb();
    var done=false;function go(){if(done)return;done=true;cb()}
    if(speechSynthesis.addEventListener)speechSynthesis.addEventListener('voiceschanged',go,{once:true});
    setTimeout(go,1200);
  }
  function ttsStart(i){
    if(!ttsSupported()){toast('Trình duyệt này không hỗ trợ đọc thành tiếng');return}
    if(!cur||showSource){toast('Hãy mở một tệp để đọc');return}
    if(i==null||i<0)i=ttsVisIdx();
    if(!speechSynthesis.getVoices().length){withVoices(function(){ttsFill();ttsStart(i)});return}
    // tài liệu tiếng Việt mà máy không có giọng Việt: hướng dẫn cài (chỉ nhắc một lần mỗi phiên)
    if(ttsDocLang==='vi'&&!viVoices().length&&!ttsWarned){ttsWarned=true;openVoiceGuide(true)}
    ttsHalt(); ttsGen++; ttsPaused=false; ttsSetPlay();
    ttsEl.hidden=false; document.body.classList.add('tts-on'); ttsBtn.setAttribute('aria-pressed','true');
    var g=ttsGen;
    setTimeout(function(){ttsRead(i,g)},60); // chờ một nhịp sau cancel() để không bị nuốt câu đầu
  }
  function ttsStop(){
    ttsGen++;
    if(ttsSupported())ttsHalt();
    ttsMark(null); ttsPaused=false;
    ttsEl.hidden=true; document.body.classList.remove('tts-on'); ttsBtn.setAttribute('aria-pressed','false');
  }
  /* Tạm dừng bằng cách dừng hẳn rồi đọc lại đoạn hiện tại: chạy được cả trên Chrome Android,
     nơi speechSynthesis.pause() không có tác dụng. */
  function ttsPause(){ttsGen++;ttsHalt();ttsPaused=true;ttsSetPlay()}
  function ttsFromSel(){
    var sel=getSelection(),i=-1;
    if(sel.rangeCount){
      var n=sel.getRangeAt(0).startContainer; n=n.nodeType===3?n.parentNode:n;
      ttsBlocks().forEach(function(b,k){if(b.contains(n))i=k}); // khối sâu nhất chứa vùng chọn
    }
    sel.removeAllRanges(); hideTb(); ttsStart(i);
  }
  /* Danh sách giọng: nhóm "Tiếng Việt" (giọng tốt nhất lên đầu, ★ = giọng tự nhiên) rồi tới ngôn ngữ khác */
  function ttsFill(){
    var sel=$('ttVoice'),keep=sel.value||lsGet('md-tts-voice')||'';
    var all=speechSynthesis.getVoices().slice();
    var vi=all.filter(function(v){return isLang(v,'vi')}).sort(function(a,b){return voiceScore(b)-voiceScore(a)||a.name.localeCompare(b.name)});
    var other=all.filter(function(v){return !isLang(v,'vi')}).sort(function(a,b){return a.lang.localeCompare(b.lang)||a.name.localeCompare(b.name)});
    var auto=bestVoice('vi');
    sel.innerHTML='';
    var o0=document.createElement('option');o0.value='';
    o0.textContent='Giọng: tự động'+(auto?' ('+shortName(auto)+')':'');sel.appendChild(o0);
    function group(label,arr){
      if(!arr.length)return;
      var g=document.createElement('optgroup');g.label=label;
      arr.forEach(function(v){var o=document.createElement('option');o.value=v.voiceURI;
        o.textContent=(isNatural(v)&&isLang(v,'vi')?'★ ':'')+v.name+' ('+v.lang+')'+(v.localService===false?' · cần mạng':'');g.appendChild(o)});
      sel.appendChild(g);
    }
    group('Tiếng Việt',vi);
    if(!vi.length){var e=document.createElement('option');e.disabled=true;e.textContent='Chưa có giọng tiếng Việt (bấm "Giọng Việt?" để xem cách cài)';sel.appendChild(e)}
    group('Ngôn ngữ khác',other);
    sel.value=keep; if(sel.value!==keep)sel.value='';
  }

  /* ---- Hướng dẫn cài giọng tiếng Việt theo thiết bị đang dùng ---- */
  function platform(){
    var ua=navigator.userAgent||'',touchMac=/Macintosh/.test(ua)&&navigator.maxTouchPoints>1;
    if(/iPhone|iPad|iPod/.test(ua)||touchMac)return 'ios';
    if(/Android/i.test(ua))return 'android';
    var edge=/Edg\//.test(ua);
    if(/Windows/i.test(ua))return edge?'win-edge':'win';
    if(/Macintosh/.test(ua))return edge?'mac-edge':'mac';
    if(/CrOS/.test(ua))return 'chromeos';
    return edge?'linux-edge':'linux';
  }
  var GUIDE={
    'win-edge':['Bạn đang dùng Microsoft Edge trên Windows','<li>Edge có sẵn giọng AI rất tự nhiên: <b>Microsoft HoaiMy Online (Natural)</b> (nữ) và <b>NamMinh Online (Natural)</b> (nam). Hãy chọn một giọng này ở ô "Giọng".</li><li>Hai giọng này <b>cần có mạng</b>. Nếu danh sách chưa có, hãy kiểm tra mạng rồi tải lại trang.</li><li>Muốn đọc khi không có mạng: Cài đặt Windows → <b>Thời gian và ngôn ngữ → Giọng nói → Quản lý giọng nói → Thêm giọng nói → Tiếng Việt</b>, rồi khởi động lại Edge.</li>'],
    'win':['Bạn đang dùng Windows','<li><b>Cách tốt nhất:</b> mở UPMD bằng trình duyệt <b>Microsoft Edge</b>. Edge có giọng AI tự nhiên <b>HoaiMy</b> và <b>NamMinh</b> (cần mạng), Chrome và Firefox không có hai giọng này.</li><li>Hoặc cài giọng tiếng Việt cho Windows: Cài đặt → <b>Thời gian và ngôn ngữ → Giọng nói → Quản lý giọng nói → Thêm giọng nói → Tiếng Việt</b>. Sau đó đóng hẳn rồi mở lại trình duyệt.</li>'],
    'mac-edge':['Bạn đang dùng Microsoft Edge trên Mac','<li>Chọn giọng <b>HoaiMy Online (Natural)</b> hoặc <b>NamMinh Online (Natural)</b> ở ô "Giọng" (cần mạng).</li><li>Muốn đọc khi không có mạng: Cài đặt hệ thống → <b>Trợ năng → Nội dung được đọc → Giọng hệ thống → Quản lý giọng</b> → Tiếng Việt → tải <b>Linh</b>.</li>'],
    'mac':['Bạn đang dùng Mac','<li>Cài đặt hệ thống → <b>Trợ năng → Nội dung được đọc → Giọng hệ thống → Quản lý giọng</b> → mục <b>Tiếng Việt</b> → tải <b>Linh</b> (nên chọn bản "Nâng cao" nếu có). Sau đó mở lại trình duyệt.</li><li>Hoặc dùng trình duyệt <b>Microsoft Edge</b> để có giọng AI HoaiMy / NamMinh (cần mạng).</li>'],
    'ios':['Bạn đang dùng iPhone / iPad','<li>Cài đặt → <b>Trợ năng → Nội dung được đọc → Giọng nói → Tiếng Việt</b> → tải <b>Linh (Nâng cao)</b>.</li><li>Sau khi tải xong, đóng hẳn trình duyệt rồi mở lại trang này.</li>'],
    'android':['Bạn đang dùng Android','<li>Cài hoặc cập nhật ứng dụng <b>Dịch vụ giọng nói của Google</b> (Speech Services by Google) trên CH Play.</li><li>Cài đặt → <b>Hệ thống → Ngôn ngữ và bàn phím → Đầu ra chuyển văn bản thành lời nói</b> (tên mục có thể khác tùy máy) → chọn công cụ của Google → <b>Cài đặt dữ liệu giọng nói → Tiếng Việt</b>.</li><li>Mở lại trình duyệt sau khi cài xong.</li>'],
    'chromeos':['Bạn đang dùng Chromebook','<li>Cài đặt → <b>Hỗ trợ tiếp cận → Chuyển văn bản sang lời nói → Giọng nói</b> → tải giọng <b>Tiếng Việt</b>.</li>'],
    'linux':['Bạn đang dùng Linux','<li>Trình duyệt trên Linux thường chỉ có giọng của <b>espeak-ng</b> (cài gói <code>espeak-ng</code>), chất lượng khá máy móc.</li><li>Để có giọng tự nhiên, hãy dùng <b>Microsoft Edge</b> (giọng HoaiMy / NamMinh, cần mạng).</li>'],
    'linux-edge':['Bạn đang dùng Microsoft Edge trên Linux','<li>Chọn giọng <b>HoaiMy Online (Natural)</b> hoặc <b>NamMinh Online (Natural)</b> ở ô "Giọng" (cần mạng). Nếu chưa thấy, hãy kiểm tra mạng rồi tải lại trang.</li>']
  };
  function openVoiceGuide(auto){
    var d=$('vgDlg'),p=platform(),g=GUIDE[p]||GUIDE.linux,vs=viVoices().sort(function(a,b){return voiceScore(b)-voiceScore(a)});
    $('vgWhy').textContent=auto?'Máy của bạn chưa có giọng đọc tiếng Việt, nên trình duyệt đang đọc chữ Việt bằng giọng nước ngoài.':
      vs.length?'Máy đã có '+vs.length+' giọng tiếng Việt: '+vs.map(shortName).join(', ')+'.':'Máy của bạn chưa có giọng đọc tiếng Việt.';
    $('vgOs').textContent=g[0];
    $('vgSteps').innerHTML=g[1]; // nội dung cố định trong mã, không lấy từ tài liệu
    $('vgBest').hidden=!(vs.length&&!vs.some(isNatural)&&!/edge/.test(p));
    if(!d.open){if(d.showModal)d.showModal();else d.setAttribute('open','')}
  }
  $('ttHelp').addEventListener('click',function(){openVoiceGuide(false)});
  $('vgClose').addEventListener('click',function(){$('vgDlg').close()});
  $('vgDlg').addEventListener('click',function(e){if(e.target===this)this.close()});
  ttsBtn.addEventListener('click',function(){if(!ttsEl.hidden)ttsStop();else ttsStart(-1)});
  $('ttStop').addEventListener('click',ttsStop);
  $('ttPrev').addEventListener('click',function(){ttsStart(Math.max(0,ttsIdx-1))});
  $('ttNext').addEventListener('click',function(){ttsStart(ttsIdx+1)});
  $('ttPlay').addEventListener('click',function(){if(ttsPaused)ttsStart(ttsIdx);else ttsPause()});
  $('ttRate').value=lsGet('md-tts-rate')||'1';
  $('ttRate').addEventListener('change',function(){lsSet('md-tts-rate',this.value); if(!ttsEl.hidden&&!ttsPaused)ttsStart(ttsIdx)});
  $('ttVoice').addEventListener('change',function(){lsSet('md-tts-voice',this.value); if(!ttsEl.hidden&&!ttsPaused)ttsStart(ttsIdx)});
  if(ttsSupported()){
    ttsFill();
    if(speechSynthesis.addEventListener)speechSynthesis.addEventListener('voiceschanged',ttsFill);
    else speechSynthesis.onvoiceschanged=ttsFill;
  }

  /* ---------- Tìm trong tài liệu ----------
     Dùng CSS Custom Highlight API: tô kết quả mà KHÔNG sửa DOM, nên không đụng tới
     các thẻ <mark>/<span> chú thích. Tìm không phân biệt dấu và hoa/thường. */
  var findEl=$('find'),fq=$('fq'),fcEl=$('fc'),FMAX=5000;
  var hasHL=!!(window.CSS&&CSS.highlights&&window.Highlight);
  var fIdx=null,fHits=[],fCur=-1,fT;
  /* Gập chữ về dạng không dấu, đồng thời giữ bảng ánh xạ vị trí về chuỗi gốc
     (xử lý được cả văn bản dạng NFD, nơi dấu là ký tự riêng). */
  function foldMap(s){
    var o=[],map=[],i,c,cc;
    for(i=0;i<s.length;i++){
      cc=s.charCodeAt(i); if(cc>=0x300&&cc<=0x36f)continue;
      c=s.charAt(i);
      o.push(c==='đ'||c==='Đ'?'d':c.normalize('NFD').charAt(0).toLowerCase().charAt(0)); map.push(i);
    }
    return {s:o.join(''),map:map};
  }
  function findIndex(){
    var w=showSource?document.createTreeWalker(src,NodeFilter.SHOW_TEXT):textWalker(doc),n,nodes=[],starts=[],parts=[],pos=0;
    while((n=w.nextNode())){
      var v=n.nodeValue; if(!v.length||(n.parentNode.closest&&n.parentNode.closest('.cbh')))continue;
      nodes.push(n);starts.push(pos);parts.push(v);pos+=v.length;
    }
    var raw=parts.join('');
    return {nodes:nodes,starts:starts,raw:raw,f:foldMap(raw)};
  }
  function nodeAt(off){var st=fIdx.starts,lo=0,hi=st.length-1;
    while(lo<hi){var m=(lo+hi+1)>>1;if(st[m]<=off)lo=m;else hi=m-1}return lo}
  function mkRange(h){
    var r=document.createRange(),a=nodeAt(h[0]),b=nodeAt(h[1]-1);
    r.setStart(fIdx.nodes[a],h[0]-fIdx.starts[a]); r.setEnd(fIdx.nodes[b],h[1]-fIdx.starts[b]); return r;
  }
  function clearHL(){if(hasHL){CSS.highlights.delete('find');CSS.highlights.delete('find-cur')}}
  function drawCount(){
    var q=fq.value.trim();
    fcEl.textContent=!q?'':fHits.length?(fCur+1)+'/'+fHits.length+(fHits.length>=FMAX?'+':''):'Không thấy';
    fcEl.classList.toggle('no',!!q&&!fHits.length);
  }
  function showCur(scroll){
    drawCount();
    if(fCur<0)return;
    var r=mkRange(fHits[fCur]);
    if(scroll&&!showSource)reveal(r.startContainer); // kết quả nằm trong mục đang thu gọn thì mở ra
    if(hasHL){var one=new Highlight(r);one.priority=1;CSS.highlights.set('find-cur',one)}
    if(scroll){var b=r.getBoundingClientRect(),top=findEl.getBoundingClientRect().bottom+20;
      if(b.top<top||b.bottom>innerHeight-60)window.scrollBy({top:b.top-innerHeight*.4,behavior:'smooth'})}
  }
  /* keep=true: chạy lại sau khi trang được vẽ lại (giữ kết quả đang chọn, không cuộn). */
  function doFind(keep){
    var q=foldMap(fq.value.trim()).s,prev=fCur;
    fHits=[];fCur=-1;clearHL();
    if(!q||!cur){drawCount();return}
    if(!fIdx)fIdx=findIndex();
    var t=fIdx.f.s,map=fIdx.f.map,raw=fIdx.raw,j=0;
    while(fHits.length<FMAX&&(j=t.indexOf(q,j))>=0){
      var s=map[j],e=map[j+q.length-1]+1;
      while(e<raw.length&&raw.charCodeAt(e)>=0x300&&raw.charCodeAt(e)<=0x36f)e++; // kéo theo dấu rời phía sau
      fHits.push([s,e]); j+=q.length;
    }
    if(!fHits.length){drawCount();return}
    if(hasHL){var all=new Highlight();fHits.forEach(function(h){all.add(mkRange(h))});CSS.highlights.set('find',all)}
    if(keep&&prev>=0){fCur=Math.min(prev,fHits.length-1);showCur(false);return}
    // chọn kết quả đầu tiên nằm từ vùng đang xem trở xuống
    var top=findEl.getBoundingClientRect().bottom+10,lo=0,hi=fHits.length;
    while(lo<hi){var m=(lo+hi)>>1;if(mkRange(fHits[m]).getBoundingClientRect().top<top)lo=m+1;else hi=m}
    fCur=lo<fHits.length?lo:0; showCur(true);
  }
  function stepFind(d){
    if(!fHits.length){doFind();return}
    fCur=(fCur+d+fHits.length)%fHits.length; showCur(true);
  }
  function refind(){fIdx=null;if(!findEl.hidden&&cur)doFind(true)}
  function openFind(){
    if(!cur)return; setZen(false);
    findEl.hidden=false; fq.focus(); fq.select();
    if(fq.value.trim())doFind();
  }
  function closeFind(){findEl.hidden=true;fHits=[];fCur=-1;fIdx=null;clearHL();drawCount()}
  fq.addEventListener('input',function(){clearTimeout(fT);fT=setTimeout(function(){doFind()},150)});
  fq.addEventListener('keydown',function(e){
    if(e.key==='Enter'){e.preventDefault();clearTimeout(fT);
      if(fCur<0&&fq.value.trim()&&!fHits.length)doFind();else stepFind(e.shiftKey?-1:1)}
  });
  $('fNext').addEventListener('click',function(){stepFind(1)});
  $('fPrev').addEventListener('click',function(){stepFind(-1)});
  $('fClose').addEventListener('click',closeFind);
  $('findBtn').addEventListener('click',function(){findEl.hidden?openFind():closeFind()});

  /* ---------- Xuất tài liệu: HTML / Markdown / In ---------- */
  var exEl=$('ex');
  function esc(s){return String(s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
  function closeEx(){exEl.hidden=true;$('exBtn').setAttribute('aria-expanded','false')}
  $('exBtn').addEventListener('click',function(e){
    e.stopPropagation();var o=exEl.hidden;exEl.hidden=!o;this.setAttribute('aria-expanded',String(o));
    if(o){vp.hidden=true;$('vpBtn').setAttribute('aria-expanded','false')}
  });
  document.addEventListener('click',function(e){if(!exEl.hidden&&!exEl.contains(e.target))closeEx()});
  $('exHtml').addEventListener('click',function(){
    closeEx(); if(!cur)return;
    var c=doc.cloneNode(true);
    c.querySelectorAll('.cbh,.hlink,.hfold').forEach(function(x){x.remove()});
    c.querySelectorAll('.fh,.folded,.tflash').forEach(function(x){x.classList.remove('fh','folded','tflash');delete x.dataset.n}); // bản xuất luôn hiện đủ
    c.querySelectorAll('.speaking,.flash').forEach(function(x){x.classList.remove('speaking','flash')});
    // ảnh lấy từ thư mục đã mở (blob:) chỉ sống trong trang này: nhúng thẳng vào tệp HTML
    var blobs=Array.prototype.slice.call(c.querySelectorAll('img[src^="blob:"]'));
    if(blobs.length)toast('Đang nhúng '+blobs.length+' ảnh vào tệp HTML…');
    Promise.all(blobs.map(function(im){
      return fetch(im.src).then(function(r){return r.blob()}).then(function(b){return new Promise(function(res){
        var fr=new FileReader();fr.onload=function(){im.src=fr.result;res()};fr.onerror=function(){res()};fr.readAsDataURL(b)})}).catch(function(){});
    })).then(function(){finishExport(c)});
  });
  function finishExport(c){
    var nts=sortedAnns().filter(function(a){return a.txt});
    var foot=nts.length?'<hr><h2>Ghi chú ('+nts.length+')</h2><ol>'+nts.map(function(a){
      return '<li><blockquote>'+esc(annText(a))+'</blockquote><p>'+esc(a.txt).replace(/\n/g,'<br>')+'</p></li>'}).join('')+'</ol>':'';
    var font=document.querySelector('link[rel="stylesheet"]'),css=document.querySelector('style').textContent;
    if(c.querySelector('.katex'))css='@import url("'+KCSS+'");\n'+css;
    var html='<!DOCTYPE html>\n<html lang="vi">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n'+
      '<title>'+esc(cur.name)+'</title>\n'+(font?'<link href="'+esc(font.href)+'" rel="stylesheet">\n':'')+
      '<style>'+css+'\n#doc{display:block}\n</style>\n</head>\n<body>\n<main><div class="sheet"><article id="doc">'+
      c.innerHTML+foot+'</article></div></main>\n</body>\n</html>\n';
    downloadText(cur.name.replace(/\.[^.]*$/,'')+'.html',html,'text/html','Đã xuất bản HTML'+(cur.anns.length?' kèm '+cur.anns.length+' chú thích':''));
  }
  $('exMd').addEventListener('click',function(){
    closeEx(); if(!cur)return;
    var n=/\.(md|markdown)$/i.test(cur.name)?cur.name:cur.name.replace(/\.[^.]*$/,'')+'.md';
    downloadText(n,cur.text,'text/markdown','Đã tải "'+n+'"');
  });
  $('exPrint').addEventListener('click',function(){
    closeEx(); if(!cur)return;
    if(showSource)setMode(false);
    closeFind(); setTimeout(function(){window.print()},50);
  });

  /* ---------- Chế độ tập trung ---------- */
  function setZen(on){
    var was=document.body.classList.contains('zen');
    if(on===was)return;
    document.body.classList.toggle('zen',on);
    if(on){vp.hidden=true;$('vpBtn').setAttribute('aria-expanded','false');closeEx();closeFind();closeLib();
      toast('Chế độ tập trung: nhấn F hoặc Esc để thoát')}
    updDock();
  }
  $('zenBtn').addEventListener('click',function(){setZen(true)});
  $('zenX').addEventListener('click',function(){setZen(false)});

  /* ---------- Bảng phím tắt ---------- */
  var helpEl=$('help');
  function openHelp(){if(helpEl.open)return;if(helpEl.showModal)helpEl.showModal();else helpEl.setAttribute('open','')}
  $('helpBtn').addEventListener('click',openHelp);
  helpEl.addEventListener('click',function(e){if(e.target===helpEl)helpEl.close()}); // bấm ra ngoài để đóng

  /* ---------- Thanh trên tự ẩn khi cuộn xuống, hiện lại khi cuộn lên ---------- */
  var barEl=$('bar'),lastY=scrollY,acc=0;
  function setBarHidden(h){document.body.classList.toggle('barHide',h)}
  function barBusy(){return !vp.hidden||!exEl.hidden||!findEl.hidden||$('lib').classList.contains('open')||!!barEl.querySelector(':focus-visible')}
  addEventListener('scroll',function(){
    var y=scrollY,dy=y-lastY;lastY=y;
    if(!cur||barBusy()||y<80){acc=0;setBarHidden(false);return}
    acc=(acc>0)===(dy>0)?acc+dy:dy; // cộng dồn theo một hướng để khỏi giật khi cuộn nhẹ
    if(acc>40)setBarHidden(true);else if(acc<-24)setBarHidden(false);
  },{passive:true});
  addEventListener('mousemove',function(e){if(e.clientY<36&&document.body.classList.contains('barHide'))setBarHidden(false)},{passive:true});
  barEl.addEventListener('focusin',function(){setBarHidden(false)});
  (function(){ // chiều cao thanh trên, để cột mục lục nằm ngay bên dưới
    function upd(){document.documentElement.style.setProperty('--barH',barEl.offsetHeight+'px')}
    if(window.ResizeObserver)new ResizeObserver(upd).observe(barEl);else addEventListener('resize',upd);upd();
  })();

  /* ---------- Thanh trạng thái: mục đang đọc · % · thời gian còn lại ---------- */
  var stEl=$('st');
  function updStatus(){
    if(!cur||showSource){stEl.hidden=true;return}
    var f=updProg(),left=Math.ceil(curWords*(1-f)/200),parts=[];
    stEl.innerHTML='';
    if(heads.length&&headIdx>=0){
      var b=document.createElement('b');b.textContent='Mục '+(headIdx+1)+'/'+heads.length;stEl.appendChild(b);
      var nm=document.createElement('span');nm.className='sh';nm.textContent=' · '+heads[headIdx].textContent.trim().slice(0,40);stEl.appendChild(nm);
      parts.push('');
    }
    parts.push(Math.round(f*100)+'%');
    parts.push(f>0.98?'đã đọc xong':'còn ~'+Math.max(1,left)+' phút');
    stEl.appendChild(document.createTextNode(parts.join(' · ')));
    stEl.hidden=false;
  }
  stEl.addEventListener('click',function(){openGoto()});

  /* ---------- Đi tới mục (phím G) + chuyển mục bằng J / K ---------- */
  var gotoEl=$('goto'),gq=$('gq'),gl=$('gl'),gSel=0,gRows=[];
  function drawGoto(){
    var q=foldMap(gq.value.trim()).s,base=heads.length?headLevelBase():1;
    gl.innerHTML='';gRows=[];
    heads.forEach(function(h,i){
      var t=h.textContent.trim();
      if(q&&foldMap(t).s.indexOf(q)<0)return;
      var li=document.createElement('li'),n=document.createElement('span');
      li.className='l'+(+h.tagName.charAt(1)-base+1);li.setAttribute('role','option');
      n.className='n';n.textContent=i+1;li.appendChild(n);li.appendChild(document.createTextNode(t));
      li.addEventListener('click',function(){gotoPick(i)});
      li.addEventListener('mousemove',function(){if(gRows[gSel]!==i){gSel=gRows.indexOf(i);markGoto()}});
      gl.appendChild(li);gRows.push(i);
    });
    if(!gRows.length){var e=document.createElement('li');e.className='empty';e.textContent=heads.length?'Không có mục nào khớp.':'Tài liệu này không có tiêu đề.';gl.appendChild(e)}
    gSel=Math.max(0,Math.min(gSel,gRows.length-1));markGoto();
  }
  function markGoto(){
    var lis=gl.querySelectorAll('li[role=option]');
    lis.forEach(function(li,k){li.setAttribute('aria-selected',String(k===gSel))});
    if(lis[gSel])lis[gSel].scrollIntoView({block:'nearest'});
  }
  function openGoto(){
    if(!cur||showSource||gotoEl.open)return;
    gq.value='';gSel=0;drawGoto();
    var k=gRows.indexOf(headIdx);if(k>=0){gSel=k;markGoto()}
    if(gotoEl.showModal)gotoEl.showModal();else gotoEl.setAttribute('open','');
    gq.focus();
  }
  function gotoPick(i){gotoEl.close();goHead(heads[i])}
  gq.addEventListener('input',function(){gSel=0;drawGoto()});
  gq.addEventListener('keydown',function(e){
    if(e.key==='ArrowDown'){e.preventDefault();gSel=Math.min(gRows.length-1,gSel+1);markGoto()}
    else if(e.key==='ArrowUp'){e.preventDefault();gSel=Math.max(0,gSel-1);markGoto()}
    else if(e.key==='Enter'){e.preventDefault();if(gRows.length)gotoPick(gRows[gSel])}
  });
  gotoEl.addEventListener('click',function(e){if(e.target===gotoEl)gotoEl.close()});
  function stepHead(d){
    var vis=heads.filter(function(h){return !hidden(h)}); // bỏ qua mục nằm trong phần đang thu gọn
    if(!vis.length)return;
    var i=-1,k;
    for(k=0;k<vis.length;k++){if(vis[k].getBoundingClientRect().top<=115)i=k;else break}
    if(d>0)goHead(vis[Math.min(vis.length-1,i+1)]);
    else{ // đang ở giữa mục thì về đầu mục, đang ở đầu mục thì về mục trước
      var atTop=i>=0&&vis[i].getBoundingClientRect().top>-20;
      goHead(vis[Math.max(0,atTop?i-1:i)]);
    }
  }

  /* ---------- Link tới từng mục: #d=<mã tài liệu>&h=<tên mục> ----------
     Link chỉ mở được trên trình duyệt có tài liệu này trong thư viện (dữ liệu chỉ lưu tại máy). */
  var IC_LINK='<svg viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>';
  function pageUrl(){return location.href.split('#')[0]}
  function setHash(slug){
    try{history.replaceState(null,'',cur?'#d='+encodeURIComponent(cur.id)+(slug?'&h='+encodeURIComponent(slug):''):pageUrl())}catch(e){}
  }
  function addHeadLinks(){
    heads.forEach(function(h){
      var b=document.createElement('button');b.className='hlink';b.type='button';
      b.setAttribute('data-noann','');b.setAttribute('aria-label','Sao chép link tới mục này');b.title='Sao chép link tới mục này';
      b.innerHTML=IC_LINK;
      b.addEventListener('click',function(e){
        e.stopPropagation();
        var u=pageUrl()+'#d='+encodeURIComponent(cur.id)+'&h='+encodeURIComponent(h.dataset.slug);
        copyText(u);setHash(h.dataset.slug);toast('Đã sao chép link tới mục "'+h.textContent.trim()+'"');
      });
      h.appendChild(b);
    });
  }
  function readHash(){
    var m={};location.hash.replace(/^#/,'').split('&').forEach(function(p){
      var kv=p.split('=');if(!kv[0])return;
      try{m[kv[0]]=decodeURIComponent(kv[1]||'')}catch(e){m[kv[0]]=kv[1]||''}
    });
    return m;
  }
  function handleHash(){
    var m=readHash();if(!m.d)return;
    var rec=records.find(function(r){return r.id===m.d});
    if(!rec){toast('Tài liệu trong link không có trong thư viện của trình duyệt này');return}
    if(cur!==rec){open(rec,{h:m.h});return}
    if(m.h){var h=doc.querySelector('#h-'+(window.CSS&&CSS.escape?CSS.escape(m.h):m.h));if(h)goHead(h)}
  }
  addEventListener('hashchange',handleHash);

  /* ---------- Bấm vào ảnh để phóng to ---------- */
  var lbEl=$('lb'),lbv=$('lbv'),lbi=$('lbi'),lbImgs=[],lbIdx=0;
  function lbShow(i){
    lbIdx=(i+lbImgs.length)%lbImgs.length;var im=lbImgs[lbIdx];
    lbv.classList.remove('z');$('lbZ').textContent='Phóng to';
    lbi.src=im.currentSrc||im.src;lbi.alt=im.alt||'';
    $('lbO').href=im.currentSrc||im.src;
    $('lbc').textContent=lbImgs.length>1?(lbIdx+1)+' / '+lbImgs.length:'';
    $('lbcap').textContent=im.alt||im.title||'';
    $('lbPrev').hidden=$('lbNext').hidden=lbImgs.length<2;
  }
  function lbZoom(){var z=lbv.classList.toggle('z');$('lbZ').textContent=z?'Thu nhỏ':'Phóng to'}
  doc.addEventListener('click',function(e){
    var im=e.target;
    if(im.tagName!=='IMG'||im.closest('a')||!im.getAttribute('src')||!getSelection().isCollapsed)return;
    lbImgs=Array.prototype.filter.call(doc.querySelectorAll('img'),function(x){return !x.closest('a')&&!!x.getAttribute('src')});
    lbShow(Math.max(0,lbImgs.indexOf(im)));
    if(lbEl.showModal)lbEl.showModal();else lbEl.setAttribute('open','');
  });
  lbi.addEventListener('click',lbZoom);
  $('lbZ').addEventListener('click',lbZoom);
  $('lbPrev').addEventListener('click',function(){lbShow(lbIdx-1)});
  $('lbNext').addEventListener('click',function(){lbShow(lbIdx+1)});
  $('lbX').addEventListener('click',function(){lbEl.close()});
  lbv.addEventListener('click',function(e){if(e.target===lbv)lbEl.close()});
  lbEl.addEventListener('keydown',function(e){
    if(e.key==='ArrowLeft'&&lbImgs.length>1){e.preventDefault();lbShow(lbIdx-1)}
    else if(e.key==='ArrowRight'&&lbImgs.length>1){e.preventDefault();lbShow(lbIdx+1)}
    else if((e.key||'').toLowerCase()==='z'){e.preventDefault();lbZoom()}
  });

  /* ---------- Mở tệp từ link (GitHub, GitLab, Gist, link trực tiếp) ---------- */
  var urlDlg=$('urlDlg'),urlIn=$('urlIn'),urlErr=$('urlErr'),urlBusy=false;
  /* Đổi link trang xem sang link tệp gốc (raw) để tải được nội dung */
  function rawUrl(u){
    var m;
    if((m=/^https?:\/\/github\.com\/([^\/]+)\/([^\/]+)\/blob\/([^?#]+)/i.exec(u)))return 'https://raw.githubusercontent.com/'+m[1]+'/'+m[2]+'/'+m[3];
    if((m=/^https?:\/\/github\.com\/([^\/]+)\/([^\/?#]+?)(?:\.git)?\/?(?:[?#].*)?$/i.exec(u)))return 'https://raw.githubusercontent.com/'+m[1]+'/'+m[2]+'/HEAD/README.md';
    if((m=/^(https?:\/\/gitlab\.com\/.+?)\/-\/blob\/([^?#]+)/i.exec(u)))return m[1]+'/-/raw/'+m[2];
    if((m=/^https?:\/\/gist\.github\.com\/([^\/]+)\/([0-9a-f]+)\/?(?:[?#].*)?$/i.exec(u)))return 'https://gist.githubusercontent.com/'+m[1]+'/'+m[2]+'/raw';
    return u;
  }
  /* Ngược lại: link raw của GitHub -> trang xem trên GitHub (dùng cho link không phải .md) */
  function blobOf(u){
    var m=/^https:\/\/raw\.githubusercontent\.com\/([^\/]+)\/([^\/]+)\/(.+)$/.exec(u);
    return m?'https://github.com/'+m[1]+'/'+m[2]+'/blob/'+m[3]:u;
  }
  function hostOf(u){try{return new URL(u).hostname.replace(/^www\./,'')}catch(e){return ''}}
  function nameOf(u){
    try{var p=new URL(u).pathname.split('/').filter(Boolean),n=decodeURIComponent(p[p.length-1]||'');
      if(/^(raw|HEAD)$/i.test(n)||!n)n=(p[1]||hostOf(u))+'.md';return n}catch(e){return 'tai-lieu.md'}
  }
  function isMdUrl(u){return /\.(md|markdown|mdx)$/i.test(u.split(/[?#]/)[0])}
  /* Ảnh / link tương đối trong tệp mở từ link: tính lại theo link gốc */
  function resolveRel(html,base){
    if(!base)return html;
    var t=document.createElement('template');t.innerHTML=html;
    function abs(v){try{return new URL(v,base).href}catch(e){return null}}
    function rel(v){return !!v&&!/^([a-z][a-z0-9+.\-]*:|\/\/|#)/i.test(v)}
    t.content.querySelectorAll('img[src]').forEach(function(im){var v=im.getAttribute('src');if(rel(v)){var a=abs(v);if(a)im.setAttribute('src',a)}});
    t.content.querySelectorAll('a[href]').forEach(function(a){
      var v=a.getAttribute('href');if(!rel(v))return;
      var u=abs(v);if(!u)return;
      if(isMdUrl(u)){a.setAttribute('href',u);a.setAttribute('data-md','')}else a.setAttribute('href',blobOf(u));
    });
    return t.innerHTML;
  }
  function fetchMd(input){
    var u=input.trim();
    if(!/^https?:\/\//i.test(u))u='https://'+u;
    try{u=new URL(u).href}catch(e){return Promise.reject('Link không hợp lệ.')}
    var raw=rawUrl(u);
    return fetch(raw,{credentials:'omit',redirect:'follow'}).then(function(r){
      if(!r.ok)throw r.status===404?'Không tìm thấy tệp (lỗi 404). Hãy kiểm tra lại link, hoặc kho mã đang ở chế độ riêng tư.':'Máy chủ trả về lỗi '+r.status+'.';
      if((+r.headers.get('content-length')||0)>5e6)throw 'Tệp quá lớn (trên 5 MB).';
      var ct=r.headers.get('content-type')||'';
      return r.text().then(function(t){
        if(t.length>5e6)throw 'Tệp quá lớn (trên 5 MB).';
        if(/html/i.test(ct)&&/^\s*<(!doctype|html|head)/i.test(t))
          throw 'Link này là một trang web chứ không phải tệp Markdown. Hãy dùng link tới tệp .md (trên GitHub: mở tệp rồi bấm nút "Raw").';
        return {text:t,src:r.url||raw};
      });
    },function(){
      throw 'Không tải được. Trang này có thể không cho trình duyệt tải trực tiếp (chặn CORS), hoặc bạn đang mất mạng.';
    });
  }
  /* Thêm vào thư viện: trùng nội dung thì mở bản đã có; cùng link mà nội dung đổi thì hỏi cập nhật */
  function addFromUrl(text,src,opt){
    var h=hash(norm(text)),name=nameOf(src);
    var dup=records.find(function(x){return hOf(x)===h});
    if(dup){if(!dup.src){dup.src=src}open(dup,opt);toast('Tệp này đã có trong thư viện, mở bản đã lưu');return}
    var old=records.find(function(x){return x.src===src}),rec=newRec(name,text);rec.h=h;rec.src=src;
    if(old){
      var na=old.anns.length+(old.lost||[]).length;
      if(confirm('Link này đã được mở trước đây, và nội dung trên mạng đã thay đổi.\n\nOK: cập nhật bản cũ'+(na?' ('+na+' chú thích sẽ được tự gắn lại theo nội dung mới)':'')+'.\nHủy: giữ cả hai.')){
        rec.id=old.id;rec.name=old.name;rec.added=old.added;rec.pos=old.pos||0;rec.folds=old.folds;
        if(na){ensureAnchors(old);rec.anns=old.anns;rec.lost=old.lost||[];rec.plen=old.plen;rec.rv=RV;rec.reanchor=true;rec.announce=true}
      }else rec.name=uniqueName(name);
    }else if(records.some(function(x){return x.name===name}))rec.name=uniqueName(name);
    records=records.filter(function(x){return x.id!==rec.id});records.unshift(rec);
    tx('readwrite',function(s){return s.put(rec)}).catch(function(){});
    var m=open(rec,opt);if(!m)toast('Đã mở "'+rec.name+'" từ '+hostOf(src));
  }
  function openUrl(input,opt){
    if(urlBusy)return Promise.resolve(false);
    urlBusy=true;toast('Đang tải tệp…');
    return fetchMd(input).then(function(r){urlBusy=false;addFromUrl(r.text,r.src,opt);return true},
      function(e){urlBusy=false;$('toast').hidden=true;throw typeof e==='string'?e:'Không tải được tệp.'});
  }
  function openUrlDlg(){
    urlErr.hidden=true;urlIn.value='';$('urlGo').disabled=false;closeLib();
    if(urlDlg.showModal)urlDlg.showModal();else urlDlg.setAttribute('open','');
    urlIn.focus();
  }
  $('urlForm').addEventListener('submit',function(e){
    e.preventDefault();
    var v=urlIn.value.trim();if(!v){urlIn.focus();return}
    urlErr.hidden=true;$('urlGo').disabled=true;$('urlGo').textContent='Đang tải…';
    openUrl(v).then(function(){urlDlg.close()},function(msg){urlErr.textContent=msg;urlErr.hidden=false;urlIn.focus()})
      .then(function(){$('urlGo').disabled=false;$('urlGo').textContent='Mở'});
  });
  $('urlCancel').addEventListener('click',function(){urlDlg.close()});
  urlDlg.addEventListener('click',function(e){if(e.target===urlDlg)urlDlg.close()});
  $('urlBtn').addEventListener('click',openUrlDlg);
  $('libUrl').addEventListener('click',openUrlDlg);

  /* Bấm link trong tài liệu: "#mục" thì cuộn tới trong trang, link tới tệp .md thì mở ngay trong ứng dụng */
  doc.addEventListener('click',function(e){
    var a=e.target.closest&&e.target.closest('a[href]');
    if(!a||!doc.contains(a)||e.ctrlKey||e.metaKey||e.shiftKey)return;
    var href=a.getAttribute('href');
    if(href.charAt(0)==='#'){
      e.preventDefault();
      var id=href.slice(1);try{id=decodeURIComponent(id)}catch(x){}
      var t=null;try{t=doc.querySelector('#'+CSS.escape(id))||doc.querySelector('#h-'+CSS.escape(slugify(id,{})))}catch(x){}
      if(!t){toast('Không tìm thấy vị trí "'+id+'" trong tài liệu');return}
      reveal(t);
      if(isHead(t)){goHead(t);return}
      t.scrollIntoView({behavior:'smooth',block:'center'});
      t.classList.remove('tflash');void t.offsetWidth;t.classList.add('tflash');
      return;
    }
    if(a.hasAttribute('data-local')&&cur&&cur.bundle){ // link tới tệp .md khác trong cùng thư mục đã mở
      e.preventDefault();
      var lp=a.getAttribute('data-local'),tr=records.find(function(r){return r.bundle===cur.bundle&&r.path===lp});
      if(!tr){toast('Tệp "'+lp+'" không nằm trong thư mục đã mở');return}
      var lh=a.getAttribute('data-h');open(tr,lh?{h:slugify(decodeURIComponent(lh),{})}:null);return;
    }
    if(a.hasAttribute('data-md')){
      e.preventDefault();
      var hh=href.split('#')[1];
      openUrl(href.split('#')[0],hh?{h:slugify(decodeURIComponent(hh),{})}:null).catch(function(msg){
        toast(msg+' Mở link trong tab mới thay thế.');window.open(blobOf(href),'_blank','noopener');
      });
    }
  });

  /* ---------- Phông chữ + giãn dòng ---------- */
  var FONTS={serif:'"Literata",Georgia,"Times New Roman",serif',sans:'system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif',
    easy:'"Atkinson Hyperlegible",system-ui,sans-serif',mono:'"JetBrains Mono",ui-monospace,monospace'};
  var EASY_CSS='https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400&display=swap';
  function applyFf(k,persist){
    if(!FONTS[k])k='serif';
    if(k==='easy')loadCss(EASY_CSS); // chỉ tải phông khi được chọn
    document.documentElement.style.setProperty('--ff',FONTS[k]);
    $('ffSeg').querySelectorAll('button').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.ff===k))});
    if(persist)lsSet('md-ff',k);
  }
  function applyLh(v,persist){
    v=String(v);if(!/^(1\.5|1\.7|1\.95|2\.25)$/.test(v))v='1.7';
    document.documentElement.style.setProperty('--lh',v);
    $('lhSeg').querySelectorAll('button').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.lh===v))});
    if(persist)lsSet('md-lh',v);
  }
  $('ffSeg').querySelectorAll('button').forEach(function(b){b.addEventListener('click',function(){applyFf(b.dataset.ff,true)})});
  $('lhSeg').querySelectorAll('button').forEach(function(b){b.addEventListener('click',function(){applyLh(b.dataset.lh,true)})});
  $('rs').addEventListener('click',function(){applyFf('serif',true);applyLh('1.7',true)});
  applyFf(lsGet('md-ff')||'serif');applyLh(lsGet('md-lh')||'1.7');

  /* =================== Cài như ứng dụng (PWA) =================== */
  var installEvt=null;
  if('serviceWorker' in navigator&&/^https?:$/.test(location.protocol))
    addEventListener('load',function(){navigator.serviceWorker.register('sw.js').catch(function(){})});
  addEventListener('beforeinstallprompt',function(e){e.preventDefault();installEvt=e;$('installBtn').hidden=false;$('installBtn2').hidden=false});
  addEventListener('appinstalled',function(){installEvt=null;$('installBtn').hidden=true;$('installBtn2').hidden=true;toast('Đã cài UPMD như một ứng dụng')});
  function doInstall(){
    if(!installEvt){toast('Hãy dùng menu của trình duyệt: "Cài đặt ứng dụng" hoặc "Thêm vào màn hình chính"');return}
    installEvt.prompt();installEvt.userChoice.then(function(){installEvt=null;$('installBtn').hidden=true;$('installBtn2').hidden=true});
  }
  $('installBtn').addEventListener('click',doInstall);$('installBtn2').addEventListener('click',doInstall);
  /* Mở tệp .md bằng UPMD từ hệ điều hành (chuột phải → Mở bằng), khi đã cài ứng dụng */
  var libReady;
  if('launchQueue' in window)launchQueue.setConsumer(function(p){
    if(!p||!p.files||!p.files.length)return;
    Promise.all(p.files.map(function(h){return h.getFile()})).then(function(fs){(libReady||Promise.resolve()).then(function(){openFiles(fs)})});
  });

  /* ---------- Phím tắt ---------- */
  document.addEventListener('keydown',function(e){
    if(helpEl.open||gotoEl.open||lbEl.open||urlDlg.open||$('vgDlg').open)return; // <dialog> tự xử lý Esc và phím riêng
    var k=(e.key||'').toLowerCase();
    if(e.key==='Escape'){
      if(!lmenu.hidden){closeLMenu();return}
      if(!snEl.hidden){closeNote(true);return}
      if(tb.style.display==='flex'){if(pend)getSelection().removeAllRanges();hideTb();return}
      if(reatt){reatt=null;drawAnnList();toast('Đã hủy gắn lại chú thích');return}
      if(!findEl.hidden){closeFind();return}
      if(document.body.classList.contains('zen')){setZen(false);return}
      vp.hidden=true;$('vpBtn').setAttribute('aria-expanded','false');closeEx();closeLib();return;
    }
    if((e.ctrlKey||e.metaKey)&&!e.altKey&&k==='f'&&cur){e.preventDefault();openFind();return}
    var tg=e.target,typing=tg&&(/^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName)||tg.isContentEditable);
    if(typing||e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.key==='?'){e.preventDefault();openHelp();return}
    if(!cur)return;
    if(e.key==='/'&&!pend){e.preventDefault();openFind();return}
    if(k==='f'&&!pend){e.preventDefault();setZen(!document.body.classList.contains('zen'));return}
    if(showSource)return;
    if(pend){
      if(/^[1-4]$/.test(k)){e.preventDefault();addAnn('hl',COLORS[+k-1][0])}
      else if(k==='u'){e.preventDefault();addAnn('ul')}
      else if(k==='n'){e.preventDefault();addAnn('nt')}
      else if(k==='r'){e.preventDefault();ttsFromSel()}
      else if(k==='l'){e.preventDefault();var sl=getSelection();if(sl.rangeCount)showLookup(sl.getRangeAt(0).getBoundingClientRect())}
      return;
    }
    if(k==='t'){e.preventDefault();toggleSide('toc')}
    else if(k==='a'){e.preventDefault();toggleSide('ann')}
    else if(k==='j'){e.preventDefault();stepHead(1)}
    else if(k==='k'){e.preventDefault();stepHead(-1)}
    else if(k==='g'){e.preventDefault();openGoto()}
    else if(k==='b'){e.preventDefault();openDocMenu(cur,$('saveBtn'))}
    else if(e.key==='['){e.preventDefault();stepTab(-1)}
    else if(e.key===']'){e.preventDefault();stepTab(1)}
  });

  libReady=loadAll().then(function(){drawTabs();handleHash()}); // mở lại tài liệu (và mục) theo link / khi tải lại trang
})();