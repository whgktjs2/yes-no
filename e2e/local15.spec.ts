import {test,expect} from '@playwright/test';
test('15 clients',async({browser})=>{
 test.setTimeout(180000);
 const errors:string[]=[];
 const pages=await Promise.all(Array.from({length:15},async(_,i)=>{
 const p=await browser.newPage({viewport:i%2?{width:375,height:812}:{width:1280,height:720},hasTouch:i%2===1,isMobile:i%2===1});
 p.on('pageerror',e=>errors.push(e.message));return p;
 }));
 const first=pages[0];
 await first.goto('/');
 await first.locator('.create-button').click();
 await first.getByTestId('my-status').waitFor();
 const url=first.url();
 await Promise.all(pages.slice(1).map(p=>p.goto(url)));
 const full=()=>Promise.all(pages.map(p=>expect(p.locator('.connection-indicator')).toContainText('15/15',{timeout:30000})));
 await full();
 console.log('15 connected');
 for(let k=0;k<4;k++){
 await Promise.all(pages.map((p,i)=>p.getByRole('button',{name:(i+k)%2?'NO':'YES',exact:true}).click()));
 await Promise.all(pages.map(p=>expect(p.locator('.answer-YES')).toHaveCount(k%2?7:8)));
 }
 console.log('60 choices');
 const layout=await Promise.all(pages.map(p=>p.evaluate(()=>{const grid=document.querySelector('.people-grid')!,dock=document.querySelector('.call-dock')!;grid.scrollTop=grid.scrollHeight;return [document.documentElement.scrollWidth>innerWidth,grid.getBoundingClientRect().bottom>dock.getBoundingClientRect().top+1,document.querySelector('.answer-picker')!.getBoundingClientRect().bottom>innerHeight,document.querySelectorAll('.avatar-disc').length]})));
 console.log(JSON.stringify([...new Set(layout.map(x=>JSON.stringify(x)))]));
 await Promise.all(pages.map(p=>p.getByRole('button',{name:/채팅 열기/}).click()));
 for(let k=0;k<4;k++){
 if(k) await first.waitForTimeout(1000);
 await Promise.all(pages.map(async(p,i)=>{await p.locator('textarea').fill('참가자'+i+'회차'+k);await p.locator('.chat-form button').click()}));
 await Promise.all(pages.map(p=>expect(p.locator('.chat-bubble')).toHaveCount(Math.min(50,15*(k+1)),{timeout:20000})));
 }
 await expect(first.locator('.chat-bubble').filter({hasText:'회차3'})).toHaveCount(15,{timeout:30000});
 const expected=await first.locator('.chat-bubble').allTextContents();
 await Promise.all(pages.map(p=>expect(p.locator('.chat-bubble')).toHaveText(expected,{timeout:20000})));
 console.log('60 messages, last 50 identical');
 await Promise.all(pages.slice(1,6).map(p=>p.reload()));
 await full();
 await Promise.all(pages.slice(1,6).map(p=>expect(p.locator('.answer-YES')).toHaveCount(7)));
 console.log('5 rejoined',errors);
 expect(errors).toEqual([]);
 expect(layout.every(x=>x.join()==='false,false,false,15')).toBeTruthy();
});
