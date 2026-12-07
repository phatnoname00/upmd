/* =====================================================================
   js/core.js – Phần logic thuần của UPMD (không đụng tới giao diện / DOM).
   Dùng được ở cả trình duyệt (window.UPMD.core) lẫn Node (require) để chạy kiểm thử:
     node --test tests/
   Gồm: băm nội dung, gập chữ không dấu, neo + gắn lại chú thích, đường dẫn trong thư mục,
   link GitHub/GitLab, nhận diện ngôn ngữ và chấm điểm giọng đọc, link tra từ.
   ===================================================================== */
(function(root,factory){
  var m=factory();
  if(typeof module==='object'&&module.exports)module.exports=m;
  else (root.UPMD=root.UPMD||{}).core=m;
})(this,function(){
  'use strict';

  /* ---------- Chữ, băm, tên tệp ---------- */
  function norm(s){return s.replace(/^﻿/,'').replace(/\r\n?/g,'\n')}
  function hash(s){ // cyrb53 + độ dài: nhanh, đủ chính xác cho tệp văn bản
    var h1=0xdeadbeef,h2=0x41c6ce57,i,c;
    for(i=0;i<s.length;i++){c=s.charCodeAt(i);h1=Math.imul(h1^c,2654435761);h2=Math.imul(h2^c,1597334677)}
    h1=Math.imul(h1^(h1>>>16),2246822507)^Math.imul(h2^(h2>>>13),3266489909);
    h2=Math.imul(h2^(h2>>>16),2246822507)^Math.imul(h1^(h1>>>13),3266489909);
    return (h2>>>0).toString(16)+(h1>>>0).toString(16)+'.'+s.length;
  }
  function esc(s){return String(s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
  /* "a.md" đã có -> "a (2).md"; taken: danh sách tên đang dùng */
  function uniqueName(n,taken){
    var m=/^(.*?)(\.[^.]*)?$/.exec(n),b=m[1],e=m[2]||'',i=2;
    while(taken.indexOf(b+' ('+i+')'+e)>=0)i++;
    return b+' ('+i+')'+e;
  }
  function readMins(t){return Math.max(1,Math.round(t.split(/\s+/).length/200))}
  function isImgFile(f){return /^image\//.test(f.type||'')||/\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(f.name)}
  function isMdFile(f){return /\.(md|markdown|mdx|txt)$/i.test(f.name)||/^text\/(markdown|x-markdown)/.test(f.type||'')}
  /* Nhãn nhóm theo ngày trong thư viện; now: mốc "hôm nay" (để kiểm thử) */
  function dayLabel(t,now){
    var d=new Date(t),n=now!=null?new Date(now):new Date();d.setHours(0,0,0,0);n.setHours(0,0,0,0);
    var diff=Math.round((n-d)/864e5);
    if(diff<=0)return 'Hôm nay'; if(diff===1)return 'Hôm qua'; if(diff<=7)return '7 ngày qua'; if(diff<=30)return '30 ngày qua';
    return 'Tháng '+(d.getMonth()+1)+'/'+d.getFullYear();
  }

  /* ---------- Gập chữ không dấu ---------- */
  function fold(s){ // bỏ dấu, hạ chữ thường, giữ nguyên độ dài
    s=s.normalize('NFC');var o='',i,c;
    for(i=0;i<s.length;i++){c=s.charAt(i);o+=(c==='đ'||c==='Đ')?'d':c.normalize('NFD').charAt(0).toLowerCase()}
    return o;
  }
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
  /* Tên mục dạng không dấu (dùng làm id và trong link): "Cài đặt nhanh" -> "cai-dat-nhanh" */
  function slugify(t,used){
    var s=foldMap(t).s.replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,60)||'muc',b=s,i=2;
    while(used[s])s=b+'-'+(i++);
    used[s]=1;return s;
  }

  /* ---------- Neo chú thích: lưu đoạn trích + ngữ cảnh để gắn lại khi nội dung đổi ---------- */
  var CTX=32;
  function anchor(a,p){a.q=p.slice(a.s,a.e);a.pre=p.slice(Math.max(0,a.s-CTX),a.s);a.suf=p.slice(a.e,a.e+CTX)}
  function noQ(a){return typeof a.q!=='string'}
  function fillAnchors(rec,p){rec.anns.forEach(function(a){if(noQ(a))anchor(a,p)});rec.plen=p.length}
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

  /* ---------- Đường dẫn trong thư mục đã mở ---------- */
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
  /* Các đường dẫn tương đối (ảnh, link tham chiếu) mà một tệp Markdown dùng tới */
  function refsOf(t){
    var out=[],m,re=[/!\[[^\]]*\]\(\s*<?([^)\s>]+)>?/g,/<img\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi,/^[ \t]*\[[^\]]+\]:[ \t]*<?(\S+?)>?(?:[ \t]|$)/gm];
    re.forEach(function(r){while((m=r.exec(t)))if(isRelRef(m[1]))out.push(m[1])});
    return out;
  }

  /* ---------- Mở tệp từ link ---------- */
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

  /* ---------- Đọc thành tiếng: ngôn ngữ, cắt câu, chấm điểm giọng ---------- */
  var VI_CHARS=/[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệịỉọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;
  var EN_WORDS=/\b(the|and|is|are|of|to|with|for|this|that|you|your|it|in|on|be|can|will|not|or|from|by|an|as|at|we|use|using)\b/gi;
  function ttsLangOf(text){ // 'vi' hoặc 'en' cho cả tài liệu
    var w=text.slice(0,20000).split(/\s+/).filter(function(x){return /[a-zà-ỹđ]/i.test(x)});
    if(!w.length)return 'vi';
    var vi=w.filter(function(x){return VI_CHARS.test(x)}).length;
    return vi/w.length>0.12?'vi':'en';
  }
  /* Ngôn ngữ cho một đoạn đọc, biết ngôn ngữ chính của cả tài liệu (docLang) */
  function ttsLangFor(txt,docLang){
    if(VI_CHARS.test(txt))return 'vi';
    if(docLang!=='vi')return 'en';
    var words=txt.split(/\s+/).length,en=(txt.match(EN_WORDS)||[]).length;
    return words>=4&&en/words>0.2?'en':'vi'; // câu không dấu trong tài liệu Việt: chỉ coi là tiếng Anh khi có nhiều từ tiếng Anh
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
  function isLang(v,l){return String(v.lang||'').toLowerCase().replace('_','-').indexOf(l)===0}
  var NATURAL=/natural|neural|online|enhanced|premium|nâng cao|wavenet/i;
  function voiceScore(v){
    var n=v.name||'',s=10;
    if(NATURAL.test(n))s+=50;
    if(/hoaimy|hoài my|namminh|nam minh/i.test(n))s+=20;
    if(/\blinh\b/i.test(n))s+=15;
    if(/google/i.test(n))s+=12;
    if(/microsoft an\b|\ban -/i.test(n))s-=3; // giọng cũ của Windows, nghe như máy
    if(v.localService===false)s+=2;
    return s;
  }
  function isNatural(v){return NATURAL.test(v.name||'')}
  function shortName(v){
    return (v.name||'').replace(/^Microsoft\s+/i,'').replace(/\s*-\s*(Vietnamese|English).*$/i,'').replace(/\s*\((Vietnam|Viet Nam)\)/i,'').trim()||v.name;
  }
  /* Thiết bị đang dùng, để hiện đúng hướng dẫn cài giọng tiếng Việt */
  function platform(ua,touchPoints){
    ua=ua||'';var touchMac=/Macintosh/.test(ua)&&touchPoints>1;
    if(/iPhone|iPad|iPod/.test(ua)||touchMac)return 'ios';
    if(/Android/i.test(ua))return 'android';
    var edge=/Edg\//.test(ua);
    if(/Windows/i.test(ua))return edge?'win-edge':'win';
    if(/Macintosh/.test(ua))return edge?'mac-edge':'mac';
    if(/CrOS/.test(ua))return 'chromeos';
    return edge?'linux-edge':'linux';
  }

  /* ---------- Tra từ: [nhãn, link, mô tả] ---------- */
  function lookupLinks(q,docLang){
    var e=encodeURIComponent(q),vi=VI_CHARS.test(q)||docLang==='vi'&&!/^[\x00-\x7f]+$/.test(q),word=q.split(' ').length<=3;
    var out=[];
    if(word)out.push(['Từ điển',/^[a-z' -]+$/i.test(q)&&!vi?'https://dictionary.cambridge.org/dictionary/english-vietnamese/'+encodeURIComponent(q.toLowerCase()):'https://vi.wiktionary.org/wiki/'+e,'Tra nghĩa từ']);
    out.push(['Dịch','https://translate.google.com/?sl=auto&tl='+(vi?'en':'vi')+'&op=translate&text='+e,vi?'Dịch sang tiếng Anh':'Dịch sang tiếng Việt']);
    out.push(['Wikipedia','https://'+(vi||!/^[\x00-\x7f]+$/.test(q)?'vi':'en')+'.wikipedia.org/w/index.php?search='+e,'Tìm trên Wikipedia']);
    out.push(['Google','https://www.google.com/search?q='+e,'Tìm trên Google']);
    return out;
  }

  return {
    norm:norm,hash:hash,esc:esc,uniqueName:uniqueName,readMins:readMins,isImgFile:isImgFile,isMdFile:isMdFile,dayLabel:dayLabel,
    fold:fold,foldMap:foldMap,slugify:slugify,
    CTX:CTX,anchor:anchor,noQ:noQ,fillAnchors:fillAnchors,ctxScore:ctxScore,normMap:normMap,locate:locate,reanchor:reanchor,
    normPath:normPath,dirOf:dirOf,isRelRef:isRelRef,joinPath:joinPath,refsOf:refsOf,
    rawUrl:rawUrl,blobOf:blobOf,hostOf:hostOf,nameOf:nameOf,isMdUrl:isMdUrl,
    VI_CHARS:VI_CHARS,ttsLangOf:ttsLangOf,ttsLangFor:ttsLangFor,ttsChunk:ttsChunk,
    isLang:isLang,voiceScore:voiceScore,isNatural:isNatural,shortName:shortName,platform:platform,
    lookupLinks:lookupLinks
  };
});
