/* Kiểm thử js/render.js trong trình duyệt. Mở tests/browser.html (bấm đúp tệp, hoặc qua máy chủ tĩnh). */
(function(){
  'use strict';
  var out=document.getElementById('out'),pass=0,fail=0;
  var R=window.UPMD&&window.UPMD.render,C=window.UPMD&&window.UPMD.core;
  function test(name,fn){
    var li=document.createElement('li');li.textContent=name;
    try{fn();li.className='ok';pass++}
    catch(e){li.className='bad';fail++;var p=document.createElement('pre');p.textContent=String(e&&e.message||e);li.appendChild(p)}
    out.appendChild(li);
  }
  function ok(c,m){if(!c)throw new Error(m||'Sai')}
  function eq(a,b,m){if(a!==b)throw new Error((m?m+': ':'')+'nhận '+JSON.stringify(a)+', cần '+JSON.stringify(b))}
  function dom(html){var t=document.createElement('template');t.innerHTML=html;return t.content}

  if(!R||!C||!window.marked||!window.DOMPurify){
    document.getElementById('sum').textContent='Không nạp được thư viện (kiểm tra mạng) hoặc js/core.js, js/render.js';
    document.getElementById('sum').className='bad';return;
  }

  test('Markdown cơ bản: tiêu đề, đậm, bảng',function(){
    var d=dom(R.render('# Tiêu đề\n\n**đậm**\n\n|a|b|\n|-|-|\n|1|2|'));
    eq(d.querySelector('h1').textContent,'Tiêu đề');
    ok(d.querySelector('strong'),'thiếu <strong>');
    ok(d.querySelector('table td'),'thiếu bảng');
  });

  test('Bộ lọc HTML: bỏ script, onclick, iframe, javascript:',function(){
    var d=dom(R.render('<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">\n\n<iframe src="https://x.com"></iframe>\n\n[x](javascript:alert(1))'));
    ok(!d.querySelector('script'),'còn <script>');
    ok(!d.querySelector('iframe'),'còn <iframe>');
    var im=d.querySelector('img');ok(im&&!im.hasAttribute('onerror'),'còn onerror');
    var a=d.querySelector('a');ok(!a||!/^javascript:/i.test(a.getAttribute('href')||''),'còn link javascript:');
  });

  test('Bộ lọc chặt (v4): bỏ <style>, <form>, <button>, thuộc tính style',function(){
    var d=dom(R.render('<style>body{display:none}</style>\n\n<form action="https://x"><input name="p"><button>Gửi</button></form>\n\n<p style="position:fixed">x</p>'));
    ok(!d.querySelector('style'),'còn <style>');
    ok(!d.querySelector('form'),'còn <form>');
    ok(!d.querySelector('button'),'còn <button>');
    ok(!d.querySelector('[style]'),'còn thuộc tính style');
  });

  test('Bản dựng cũ (v3) vẫn giữ thuộc tính style để gắn lại chú thích cũ',function(){
    var d=dom(R.render('<p style="color:red">x</p>',3));
    ok(d.querySelector('[style]'),'v3 phải giữ style');
  });

  test('Công thức toán: $..$ và $$..$$, không nhầm "$5 và $10"',function(){
    var d=dom(R.render('Ví dụ $a^2$ và\n\n$$\\int_0^1 x\\,dx$$\n\nGiá $5 và $10'));
    var m=d.querySelectorAll('.math');
    eq(m.length,2,'số công thức');
    eq(m[0].dataset.tex,'a^2');
    ok(m[1].classList.contains('math-d'),'công thức khối');
    ok(m[0].hasAttribute('data-noann'),'công thức phải có data-noann');
    ok(d.textContent.indexOf('$5 và $10')>=0,'"$5 và $10" bị coi là công thức');
  });

  test('Sơ đồ mermaid: khối ```mermaid thành .mmd',function(){
    var d=dom(R.render('```mermaid\ngraph TD; A-->B\n```'));
    var m=d.querySelector('.mmd');ok(m,'thiếu .mmd');
    eq(m.querySelector('.mmd-src').textContent.trim(),'graph TD; A-->B');
  });

  test('Tô màu code bằng highlight.js',function(){
    if(!window.hljs)throw new Error('chưa nạp highlight.js');
    var d=dom(R.render('```js\nvar x = 1;\n```'));
    ok(d.querySelector('code.hljs span'),'chưa tô màu');
  });

  test('Chú thích cuối trang [^1]',function(){
    var d=dom(R.render('Câu có chú thích[^a] và[^b].\n\n[^a]: Nội dung A.\n[^b]: Nội dung B.'));
    var refs=d.querySelectorAll('sup.fnref a');
    eq(refs.length,2,'số chỗ trích');
    eq(refs[0].textContent,'1');
    var li=d.querySelectorAll('section.footnotes li');
    eq(li.length,2,'số chú thích');
    ok(li[0].textContent.indexOf('Nội dung A.')>=0);
    ok(!d.textContent.match(/\[\^a\]:/),'còn dòng định nghĩa thô');
  });

  test('Chú thích không có định nghĩa: giữ nguyên chữ',function(){
    var d=dom(R.render('Không có [^x] định nghĩa.'));
    ok(d.textContent.indexOf('[^x]')>=0);
    ok(!d.querySelector('.footnotes'));
  });

  test('Khung chú ý > [!WARNING]',function(){
    var d=dom(R.render('> [!WARNING]\n> Cẩn thận khi xóa.'));
    var bq=d.querySelector('blockquote.callout.co-warning');ok(bq,'thiếu khung');
    eq(bq.querySelector('.co-t').textContent,'Cảnh báo');
    ok(bq.textContent.indexOf('[!WARNING]')<0,'còn chữ [!WARNING]');
  });

  test('plainOf: toàn văn bỏ qua công thức, sơ đồ, tiêu đề khung chú ý',function(){
    var p=R.plainOf(R.render('Trước $x+y$ sau.\n\n> [!NOTE]\n> Nội dung.'));
    ok(p.indexOf('x+y')<0,'công thức lọt vào toàn văn');
    ok(p.indexOf('Ghi chú')<0,'tiêu đề khung lọt vào toàn văn');
    ok(p.indexOf('Trước')>=0&&p.indexOf('sau.')>=0&&p.indexOf('Nội dung.')>=0);
  });

  test('upgrade: chú thích tạo ở bản dựng v1 được gắn lại đúng chữ ở bản mới',function(){
    var text='Giá $5 và $10 cho gói A.\n\n> [!TIP]\n> Mẹo hay: dùng phím tắt.';
    var p1=R.plainOf(R.render(text,1)),q='dùng phím tắt',s=p1.indexOf(q);
    ok(s>=0,'không thấy đoạn trong bản v1');
    var rec={text:text,rv:1,anns:[{id:'x',s:s,e:s+q.length,t:'hl',c:'y'}]};
    var pN=R.plainOf(R.render(text));
    var res=R.upgrade(rec,pN);
    eq(rec.rv,R.RV,'phiên bản');
    var a=rec.anns[0];ok(a,'chú thích bị lạc');
    eq(pN.slice(a.s,a.e),q);
    ok(!res||res.lost===0,'có chú thích bị lạc');
  });

  test('ensureAnchors: điền neo theo đúng bản dựng cũ',function(){
    var text='# A\n\nMột hai ba.';
    var p1=R.plainOf(R.render(text,1)),s=p1.indexOf('hai');
    var rec={text:text,rv:1,anns:[{s:s,e:s+3,t:'ul'}]};
    R.ensureAnchors(rec);
    eq(rec.anns[0].q,'hai');
  });

  var sum=document.getElementById('sum');
  sum.textContent=(fail?'Có '+fail+' bài lỗi':'Tất cả đều đạt')+' · '+pass+'/'+(pass+fail)+' bài đạt';
  sum.className=fail?'bad':'ok';
})();
