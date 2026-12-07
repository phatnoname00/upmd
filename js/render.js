/* =====================================================================
   js/render.js – Dựng Markdown thành HTML an toàn (window.UPMD.render).
   Cần nạp SAU marked, DOMPurify, highlight.js và js/core.js.
   Gồm: công thức toán, sơ đồ mermaid, chú thích cuối trang, khung chú ý,
   bộ lọc HTML, tô màu code, toàn văn dùng để định vị chú thích.
   ===================================================================== */
(function(U){
  'use strict';
  var C=U.core,esc=C.esc;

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
  function makeMd(withFn){
    var m=marked.Marked?new marked.Marked():marked;
    m.use({gfm:true,breaks:false,extensions:MATH_EXT.concat(withFn?FN_EXT:[]),renderer:{code:MMD_CODE}});
    return m;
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

  /* ---------- Toàn văn: chỉ đếm chữ ngoài [data-noann] (công thức, sơ đồ, nút trên tiêu đề…) ---------- */
  function textWalker(root){
    return document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:function(n){
      var p=n.parentNode;return p&&p.closest&&p.closest('[data-noann]')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT}});
  }
  function plainOf(html){
    var t=document.createElement('template');t.innerHTML=html;
    var w=textWalker(t.content),n,o=[];while((n=w.nextNode()))o.push(n.nodeValue);return o.join('');
  }

  /* Bảo đảm mọi chú thích đã có neo, tính theo đúng cách dựng mà vị trí s/e đang dùng */
  function ensureAnchors(rec){
    if(rec.anns.some(C.noQ))C.fillAnchors(rec,plainOf(render(rec.text,rec.rv||1)));
  }
  /* Đưa bản ghi về cách dựng hiện tại; p = toàn văn theo cách dựng mới. Trả về kết quả gắn lại (nếu có) */
  function upgrade(rec,p){
    var res=null;
    rec.anns=rec.anns||[];
    if((rec.rv||1)<RV&&(rec.anns.length||(rec.lost||[]).length)){
      var op=plainOf(render(rec.text,rec.rv||1));C.fillAnchors(rec,op); // vị trí cũ tính theo cách dựng cũ
      if(op!==p)rec.reanchor=true;
    }else if(rec.anns.some(C.noQ))C.fillAnchors(rec,p);
    if(rec.reanchor){res=C.reanchor(rec,p);delete rec.reanchor}
    rec.rv=RV;rec.plen=p.length;
    return res;
  }

  U.render={RV:RV,render:render,textWalker:textWalker,plainOf:plainOf,ensureAnchors:ensureAnchors,upgrade:upgrade};
})(window.UPMD);
