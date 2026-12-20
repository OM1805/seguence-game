/* Card art: real playing-card faces drawn in SVG (no image files). Ported from the prototype's CardArt module. */
/* global document */
const CardArt=(()=>{
  const SUIT_ID={'♠':'S','♥':'H','♦':'D','♣':'C'};
  const RED='#c8102e',BLACK='#1b1410',GOLD='#e0a526',GOLDD='#8a5a0c',BLUE='#1f3f95',SKIN='#f4cfa4',LINE='#3a2210';
  const SUIT_PATH={
    H:'<path d="M0 46C-22 24-50 6-50-17-50-37-32-50-15-45-7-43-2-37 0-31 2-37 7-43 15-45 32-50 50-37 50-17 50 6 22 24 0 46Z"/>',
    D:'<path d="M0-50Q19-22 38 0 19 22 0 50-19 22-38 0-19-22 0-50Z"/>',
    S:'<path d="M0-49C-15-28-48-13-48 9-48 28-30 36-15 31-8 29-4 25-2 21-4 33-10 42-19 49H19C10 42 4 33 2 21 4 25 8 29 15 31 30 36 48 28 48 9 48-13 15-28 0-49Z"/>',
    C:'<circle cx="0" cy="-23" r="20"/><circle cx="-22" cy="9" r="20"/><circle cx="22" cy="9" r="20"/><circle cx="0" cy="4" r="11"/><path d="M-4 6C-4 27-10 40-19 49H19C10 40 4 27 4 6Z"/>'
  };
  // pip positions: [column 0..2, row 0..1]; rows past .5 are drawn upside down, as on printed cards
  const PIPS={2:[[1,0],[1,1]],3:[[1,0],[1,.5],[1,1]],4:[[0,0],[2,0],[0,1],[2,1]],
    5:[[0,0],[2,0],[1,.5],[0,1],[2,1]],6:[[0,0],[2,0],[0,.5],[2,.5],[0,1],[2,1]],
    7:[[0,0],[2,0],[1,.25],[0,.5],[2,.5],[0,1],[2,1]],8:[[0,0],[2,0],[1,.25],[0,.5],[2,.5],[1,.75],[0,1],[2,1]],
    9:[[0,0],[2,0],[0,1/3],[2,1/3],[1,.5],[0,2/3],[2,2/3],[0,1],[2,1]],
    10:[[0,0],[2,0],[1,1/6],[0,1/3],[2,1/3],[0,2/3],[2,2/3],[1,5/6],[0,1],[2,1]]};
  const pip=(s,x,y,size,flip)=>`<use href="#ca-${s}" x="${x-size/2}" y="${y-size/2}" width="${size}" height="${size}"${flip?` transform="rotate(180 ${x} ${y})"`:''}/>`;

  // One half of a court card (64 x 50, the cut line at the bottom). The other half is the same, turned around,
  // as on printed double-headed court cards: black outlines, flat red / blue / yellow, ermine and gold trim.
  const YEL='#f2c230',HAIR={K:'#e9e2d2',Q:'#d9a43a',J:'#c98a2b'};
  function courtHalf(rank,s,profile){
    const red=s==='H'||s==='D',robe=red?RED:BLUE,robe2=red?BLUE:RED,L=`stroke="${LINE}" stroke-width=".55" stroke-linejoin="round"`;
    const hair=HAIR[rank],hairD=rank==='K'?'#a89f8c':'#8a5414';
    let o=`<rect width="64" height="50" fill="#fffaf0"/>`;
    // the object each figure holds, behind the body
    if(rank==='K')o+=red
      ?`<path d="M49 50 44.5 4" stroke="${LINE}" stroke-width="2.4"/><path d="M49 50 44.5 4" stroke="#dfe3ea" stroke-width="1.5"/><path d="M40.5 33.5 51.5 32.3" stroke="${LINE}" stroke-width="2.6"/><path d="M40.5 33.5 51.5 32.3" stroke="${YEL}" stroke-width="1.7"/>`
      :`<path d="M12 50 16.5 15" stroke="${LINE}" stroke-width="2.6"/><path d="M12 50 16.5 15" stroke="${YEL}" stroke-width="1.7"/><circle cx="16.8" cy="12.5" r="3.6" fill="${YEL}" ${L}/><path d="M16.8 6.6v2.6M15.4 7.9h2.8" stroke="${LINE}" stroke-width=".9"/><path d="M13.3 12.5h7" stroke="${robe}" stroke-width="1"/>`;
    if(rank==='J')o+=`<path d="M52 50 49 6" stroke="${LINE}" stroke-width="2.2"/><path d="M52 50 49 6" stroke="#b77a2a" stroke-width="1.3"/><path d="M49 6 45.5 11.5 49.6 12.6Z" fill="#dfe3ea" ${L}/><path d="M49.4 10.5Q56 11 56 18.5L50 15.5Z" fill="#dfe3ea" ${L}/>`;
    // hair and veil that fall behind the shoulders
    if(rank==='Q')o+=`<path d="M21 13Q15 30 13 40L24 35Q22 24 24.5 15Z" fill="${robe2}" ${L}/><path d="M43 13Q49 30 51 40L40 35Q42 24 39.5 15Z" fill="${robe2}" ${L}/><path d="M23 14Q20 24 21 31M41 14Q44 24 43 31" stroke="${LINE}" stroke-width=".4" fill="none"/>`;
    o+=`<path d="M23.4 14Q21 24 23 29.5L27 28Q25 21 26 15ZM40.6 14Q43 24 41 29.5L37 28Q39 21 38 15Z" fill="${hair}" ${L}/>`;
    // cloak, with fold lines
    o+=`<path d="M1 50 3.5 38Q7 31.5 19 29.5H45Q57 31.5 60.5 38L63 50Z" fill="${robe}" ${L}/>`;
    o+=`<path d="M8 50 9.5 39M13 50 13.5 41M51 50 50.5 41M56 50 54.5 39" stroke="${LINE}" stroke-width=".45" opacity=".7"/>`;
    o+=`<path d="M5.5 37Q9 34.5 13 35.5M58.5 37Q55 34.5 51 35.5" stroke="${YEL}" stroke-width="1.4" fill="none"/>`;
    // ermine (K, Q) or gold (J) bands down the front of the cloak
    const band=rank==='J'?YEL:'url(#ca-erm)';
    o+=`<path d="M19 29.5 14.5 50H21L25 30.5Z" fill="${band}" ${L}/><path d="M45 29.5 49.5 50H43L39 30.5Z" fill="${band}" ${L}/>`;
    // tunic with a lattice pattern
    o+=`<path d="M25 30.5H39L43 50H21Z" fill="url(#ca-lat${red?'B':'R'})" ${L}/>`;
    // collar
    if(rank==='K')o+=`<path d="M22 29.5Q32 35 42 29.5L41 27.5Q32 31.5 23 27.5Z" fill="${YEL}" ${L}/>${[25,28.5,32,35.5,39].map((x,i)=>`<circle cx="${x}" cy="${29.6+[.4,1.5,1.9,1.5,.4][i]}" r=".9" fill="${i%2?robe2:robe}" ${L}/>`).join('')}`;
    else{let c='M21.5 28.5';for(let i=0;i<8;i++){const x=21.5+(i+1)*2.625;c+=`A1.32 1.6 0 0 0 ${x} 28.5`}
      o+=`<path d="${c}Z" fill="#fff" ${L}/>${[0,1,2,3,4,5,6].map(i=>`<path d="M${24.1+i*2.625} 28.8v2.4" stroke="${LINE}" stroke-width=".3"/>`).join('')}`}
    // chain across the chest
    o+=`<path d="M24.5 34Q32 40 39.5 34" fill="none" stroke="${YEL}" stroke-width="1.1"/><path d="M24.5 34Q32 40 39.5 34" fill="none" stroke="${LINE}" stroke-width=".25" stroke-dasharray=".7 .5"/>`;
    o+=`<path d="M32 37.2l1.6 2.2-1.6 2.2-1.6-2.2Z" fill="${robe2}" ${L}/>`;
    // hand holding the object (or a rose, for the Queen)
    if(rank==='Q')o+=`<path d="M14 44Q17 37 20.5 32" stroke="#2f7a32" stroke-width="1.1" fill="none"/><path d="M16.5 38q-4.5-.6-5 2 3.6.4 5-2" fill="#2f7a32" ${L}/>${[0,72,144,216,288].map(a=>`<circle cx="${(21+2.4*Math.cos(a*Math.PI/180)).toFixed(2)}" cy="${(30.6+2.4*Math.sin(a*Math.PI/180)).toFixed(2)}" r="2" fill="${RED}" ${L}/>`).join('')}<circle cx="21" cy="30.6" r="1.2" fill="${YEL}" ${L}/>`;
    const sleeve=(x0,y0,x,y)=>`<path d="M${x0} ${y0}Q${(x0+x)/2+(x>32?2:-2)} ${(y0+y)/2} ${x} ${y+1.2}" stroke="${LINE}" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M${x0} ${y0}Q${(x0+x)/2+(x>32?2:-2)} ${(y0+y)/2} ${x} ${y+1.2}" stroke="${robe}" stroke-width="3.9" fill="none" stroke-linecap="round"/><path d="M${x-2} ${y+2.2}h4" stroke="${YEL}" stroke-width="1.2"/>`;
    const hand=(x,y)=>`<ellipse cx="${x}" cy="${y}" rx="2.6" ry="2" fill="${SKIN}" ${L}/><path d="M${x-1.4} ${y-1.2}v2.2M${x} ${y-1.6}v2.6M${x+1.4} ${y-1.2}v2.2" stroke="${LINE}" stroke-width=".3"/>`;
    if(rank==='K')o+=red?sleeve(53,46,46.2,33.4)+hand(46.2,33.4):sleeve(10,44,15,30.5)+hand(15,30.5);
    if(rank==='Q')o+=sleeve(12,46,19.5,34.5)+hand(19.5,34.5);
    if(rank==='J')o+=sleeve(54,44,50.3,27.5)+hand(50.3,27.5);
    // neck and face
    o+=`<path d="M28.6 23H35.4V30H28.6Z" fill="${SKIN}" ${L}/><path d="M28.6 26.5q3.4 1.6 6.8 0" stroke="#c99a6e" stroke-width=".5" fill="none"/>`;
    const eye=(x)=>`<path d="M${x-1.6} 16.1Q${x} 15 ${x+1.6} 16.1Q${x} 17 ${x-1.6} 16.1Z" fill="#fff" ${L}/><circle cx="${x+(profile?-.3:0)}" cy="16.1" r=".6" fill="${LINE}"/><path d="M${x-1.8} 15.6Q${x} 14.6 ${x+1.8} 15.6" stroke="${LINE}" stroke-width=".45" fill="none"/>`;
    if(profile){
      o+=`<path d="M37.5 8.5Q30 7.5 27.2 11.6Q26.2 13.6 26.5 15.4L24.3 19.5Q24.1 20.3 25.6 20.5L25.9 21.9Q25.1 22.5 26.2 23.1Q26.1 25.4 28.4 26.4Q32.2 27.6 36 25.2Q40.4 22 40.4 16.2Q40.4 10.2 37.5 8.5Z" fill="url(#ca-skin)" ${L}/>`;
      o+=eye(29)+`<path d="M27.2 13.4 30.6 13" stroke="${LINE}" stroke-width=".55"/><path d="M26 21.6h1.6" stroke="#a3322a" stroke-width=".8"/><path d="M27.5 24.8q2.6 1.2 5-.4" stroke="#c99a6e" stroke-width=".4" fill="none"/><circle cx="29.8" cy="19.6" r="1.3" fill="#f2a1a1" opacity=".55"/>`;
      o+=`<path d="M37 14.5q2.6 2.3 0 5.2q-1.2-2.6 0-5.2Z" fill="${SKIN}" ${L}/>`;
      o+=`<path d="M31 9Q38 7 41 12Q42.5 18 40.5 24Q43 27 41 29.5Q39 25.5 38 21Q39 16 36.5 13Q34 11 31 11.5Z" fill="${hair}" ${L}/><path d="M36 13.5Q39 17 38.6 21M38.4 11.5Q41 16 40.5 22" stroke="${hairD}" stroke-width=".4" fill="none"/>`;
    }else{
      o+=`<ellipse cx="32" cy="18" rx="7.7" ry="9.1" fill="url(#ca-skin)" ${L}/>`;
      o+=eye(29)+eye(35)+`<path d="M32 16.8Q31.2 19.5 30.9 20.4Q32 21.1 33.1 20.4" stroke="${LINE}" stroke-width=".45" fill="none"/>`;
      o+=`<path d="M30.2 23.1Q32 22.4 33.8 23.1Q32 24.3 30.2 23.1Z" fill="#b8342c" ${L}/><circle cx="27.8" cy="20.6" r="1.35" fill="#f2a1a1" opacity=".55"/><circle cx="36.2" cy="20.6" r="1.35" fill="#f2a1a1" opacity=".55"/>`;
      o+=`<path d="M25 14Q24 21 25.5 24.5M39 14Q40 21 38.5 24.5" stroke="${hair}" stroke-width="1.8" fill="none"/><path d="M24.4 14.5Q23.6 21 25 24.5M39.6 14.5Q40.4 21 39 24.5" stroke="${LINE}" stroke-width=".4" fill="none"/>`;
    }
    // beard and moustache
    const bx=profile?31:32;
    if(rank==='K')o+=`<path d="M${bx-7.2} 19.5Q${bx-7.4} 29.5 ${bx-2.5} 31.5Q${bx} 33 ${bx+2.5} 31.5Q${bx+7.4} 29.5 ${bx+7.2} 19.5Q${bx+5} 25 ${bx+2} 24.6Q${bx} 25.6 ${bx-2} 24.6Q${bx-5} 25 ${bx-7.2} 19.5Z" fill="${hair}" ${L}/><path d="M${bx-4.5} 26q.6 3 2 4.6M${bx} 27v4.6M${bx+4.5} 26q-.6 3-2 4.6" stroke="${hairD}" stroke-width=".45" fill="none"/><path d="M${bx-4.6} 22.4Q${bx-2} 20.6 ${bx} 22Q${bx+2} 20.6 ${bx+4.6} 22.4Q${bx+2} 22.6 ${bx} 23Q${bx-2} 22.6 ${bx-4.6} 22.4Z" fill="${hair}" ${L}/>`;
    if(rank==='J'&&!profile)o+=`<path d="M28.6 22.2Q30.4 21.2 32 22.1Q33.6 21.2 35.4 22.2" stroke="${hairD}" stroke-width=".7" fill="none"/>`;
    // hair framing the forehead
    if(!profile)o+=`<path d="M24.3 15Q24 8.5 32 8.4Q40 8.5 39.7 15Q37 11.2 32 11.4Q27 11.2 24.3 15Z" fill="${hair}" ${L}/><path d="M27 12q1-1.6 3-1.8M34 10.2q2 .2 3 1.8" stroke="${hairD}" stroke-width=".4" fill="none"/>`;
    if(rank==='Q'&&!profile)o+=`<circle cx="24" cy="21.5" r="1.1" fill="${YEL}" ${L}/><circle cx="40" cy="21.5" r="1.1" fill="${YEL}" ${L}/>`;
    // headwear
    const hx=profile?33:32;
    if(rank==='K')o+=`<path d="M${hx-9} 12.5V3L${hx-6.2} 6.5 ${hx-3.2} 1.2 ${hx} 5.2 ${hx+3.2} 1.2 ${hx+6.2} 6.5 ${hx+9} 3V12.5Z" fill="${YEL}" ${L}/><path d="M${hx-6.4} 9V6.9M${hx+6.4} 9V6.9" stroke="${LINE}" stroke-width=".35"/>${[-6.2,0,6.2].map(d=>`<circle cx="${hx+d}" cy="${d?5.6:4.2}" r=".95" fill="${d?robe2:robe}" ${L}/>`).join('')}<rect x="${hx-9}" y="9.8" width="18" height="3" fill="${YEL}" ${L}/>${[-6,-2,2,6].map((d,i)=>`<rect x="${hx+d-.8}" y="10.5" width="1.6" height="1.6" fill="${i%2?robe:robe2}"/>`).join('')}`;
    if(rank==='Q')o+=`<path d="M${hx-8} 11.6V5.6L${hx-5} 8.2 ${hx-2.4} 3.6 ${hx} 6.6 ${hx+2.4} 3.6 ${hx+5} 8.2 ${hx+8} 5.6V11.6Z" fill="${YEL}" ${L}/>${[-2.4,2.4].map(d=>`<circle cx="${hx+d}" cy="3.4" r=".8" fill="#fff" ${L}/>`).join('')}<circle cx="${hx}" cy="8.8" r="1.1" fill="${robe}" ${L}/><path d="M${hx-8} 11.6H${hx+8}" stroke="${robe2}" stroke-width="1.2"/>`;
    if(rank==='J')o+=`<path d="M${hx-9.4} 13Q${hx-9.4} 3.4 ${hx} 3.2Q${hx+9.4} 3.4 ${hx+9.4} 13Z" fill="${robe}" ${L}/><path d="M${hx-9.4} 13H${hx+9.4}" stroke="${LINE}" stroke-width="2.6"/><path d="M${hx-9.4} 13H${hx+9.4}" stroke="${YEL}" stroke-width="1.7"/><path d="M${hx+5} 7Q${hx+17} -3 ${hx+22} 6.5Q${hx+15} 3 ${hx+6.5} 10Z" fill="#fff" ${L}/><path d="M${hx+8} 7.6Q${hx+14} 2.5 ${hx+19} 5" stroke="${LINE}" stroke-width=".35" fill="none"/>`;
    // small suit sign in the frame, as on printed court cards
    o+=pip(s,profile||rank!=='K'||red?7:57,7,9,false);
    return o;
  }
  function courtSymbol(rank,s){
    const profile=rank==='J'&&(s==='H'||s==='S'); // one-eyed Jacks are drawn side-on
    const id=`ca-${rank}${s}`,half=`<g clip-path="url(#ca-clip)">${courtHalf(rank,s,profile)}</g>`;
    return `<symbol id="${id}" viewBox="0 0 64 100"><g>${half}</g><g transform="rotate(180 32 50)">${half}</g>
      <path d="M0 50H64" stroke="${LINE}" stroke-width=".6"/><rect x=".6" y=".6" width="62.8" height="98.8" fill="none" stroke="${GOLDD}" stroke-width="1.2"/>
      <rect x="2" y="2" width="60" height="96" fill="none" stroke="${s==='H'||s==='D'?RED:BLUE}" stroke-width=".5"/></symbol>`;
  }
  let ready=false;
  function sprite(){
    if(ready)return;ready=true;
    let h=`<defs><clipPath id="ca-clip"><rect width="64" height="50"/></clipPath><pattern id="ca-lattice" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="10" height="10" fill="#7d1430"/><path d="M0 5 5 0 10 5 5 10Z" fill="none" stroke="#e0a526" stroke-width=".8" opacity=".55"/><circle cx="5" cy="5" r="1" fill="#e0a526" opacity=".7"/></pattern><radialGradient id="ca-silver" cx=".38" cy=".32" r=".75"><stop offset="0" stop-color="#ffffff"/><stop offset=".55" stop-color="#c3ccd6"/><stop offset="1" stop-color="#7d8894"/></radialGradient><radialGradient id="ca-lotus" cx=".38" cy=".32" r=".75"><stop offset="0" stop-color="#fff0f5"/><stop offset=".6" stop-color="#f08fb2"/><stop offset="1" stop-color="#b8436f"/></radialGradient><radialGradient id="ca-gold" cx=".38" cy=".32" r=".75"><stop offset="0" stop-color="#fff0b0"/><stop offset=".55" stop-color="#e8b33a"/><stop offset="1" stop-color="#a8700f"/></radialGradient><radialGradient id="ca-skin" cx=".45" cy=".4" r=".7"><stop offset="0" stop-color="#fbe0bf"/><stop offset="1" stop-color="#e9b98a"/></radialGradient><pattern id="ca-erm" width="5" height="6" patternUnits="userSpaceOnUse"><rect width="5" height="6" fill="#fff"/><path d="M2.5 1.2v2.2M1.7 2.6 2.5 3.6 3.3 2.6" stroke="#1b1410" stroke-width=".55" fill="none"/></pattern>${["R","B"].map(k=>`<pattern id="ca-lat${k}" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="4" fill="${YEL}"/><path d="M0 2 2 0 4 2 2 4Z" fill="none" stroke="${k==="R"?RED:BLUE}" stroke-width=".6"/><circle cx="2" cy="2" r=".45" fill="${LINE}"/></pattern>`).join("")}</defs>`;
    for(const s of 'SHDC')h+=`<symbol id="ca-${s}" viewBox="-50 -50 100 100"><g fill="${s==='H'||s==='D'?RED:BLACK}">${SUIT_PATH[s]}</g></symbol>`;
    for(const r of 'KQJ')for(const s of 'SHDC')h+=courtSymbol(r,s);
    const el=document.createElementNS('http://www.w3.org/2000/svg','svg');
    el.setAttribute('aria-hidden','true');el.style.cssText='position:absolute;width:0;height:0;overflow:hidden';el.innerHTML=h;
    document.body.prepend(el);
  }
  // shape: 'hand' (portrait card) or 'cell' (square board space)
  function svg(card,shape){
    sprite();
    const r=card.slice(0,-1),s=SUIT_ID[card.slice(-1)],col=s==='H'||s==='D'?RED:BLACK;
    const W=100,H=shape==='cell'?100:140;
    const ix=shape==='cell'?{x:12,y:22,fs:22,ps:12,py:33}:{x:11,y:19,fs:17,ps:11,py:29};
    const idx=(flip)=>{const g=`<text x="${ix.x}" y="${ix.y}" text-anchor="middle" font-size="${ix.fs}" font-weight="800" fill="${col}" letter-spacing="${r==='10'?-1.5:0}">${r}</text>${pip(s,ix.x,ix.py,ix.ps,false)}`;
      return flip?`<g transform="rotate(180 ${W/2} ${H/2})">${g}</g>`:g};
    let mid;
    if('KQJ'.includes(r)){
      const fw=shape==='cell'?54:62,fh=fw*100/64;
      mid=`<use href="#ca-${r}${s}" x="${(W-fw)/2}" y="${(H-fh)/2}" width="${fw}" height="${fh}"/>`;
    }else if(r==='A'){
      const z=shape==='cell'?42:46;mid=pip(s,W/2,H/2,z,false);
    }else{
      const n=+r,box=shape==='cell'?{x0:31,x1:69,y0:15,y1:85,z:n>=9?14:n>=6?16:18}:{x0:28,x1:72,y0:22,y1:118,z:n>=9?18:20};
      mid=PIPS[n].map(([c,f])=>pip(s,box.x0+(box.x1-box.x0)*c/2,box.y0+(box.y1-box.y0)*f,box.z,f>.5)).join('');
    }
    return `<svg class="cardsvg" viewBox="0 0 ${W} ${H}" aria-hidden="true" focusable="false">${idx(false)}${mid}${idx(true)}</svg>`;
  }
  // Free corner: a round coin with the four suits, as on the printed board
  // Free corner: a round coin with the four suits, as on the printed board. Styles: gold, silver, classic, lotus
  const COINS={gold:{rim:'url(#ca-gold)',edge:GOLDD,mill:'#fff3c4',band:'#1b1410',face:'#fffaf0',mid:GOLD},
    silver:{rim:'url(#ca-silver)',edge:'#5d6670',mill:'#ffffff',band:'#2a3340',face:'#f7f9fb',mid:'#aeb8c4'},
    classic:{rim:'#fffaf0',edge:'#1b1410',mill:'#1b1410',band:'#1b1410',face:'#fffaf0',mid:'#1b1410'},
    lotus:{rim:'url(#ca-lotus)',edge:'#9c2d5a',mill:'#ffe3ee',band:'#7a1f45',face:'#fff7fa',mid:'#e0a526'}};
  function coin(style){
    sprite();
    const c=COINS[style]||COINS.gold,at=[['S',50,31],['H',69,50],['C',50,69],['D',31,50]];
    const petals=style==='lotus'?[0,45,90,135,180,225,270,315].map(a=>`<ellipse cx="50" cy="12" rx="6" ry="9" transform="rotate(${a} 50 50)" fill="#f4a3c0" stroke="#9c2d5a" stroke-width=".8"/>`).join(''):'';
    return `<svg class="cardsvg" viewBox="0 0 100 100" aria-hidden="true" focusable="false">${petals}
      <circle cx="50" cy="50" r="${style==='lotus'?38:43}" fill="${c.rim}" stroke="${c.edge}" stroke-width="2"/>
      ${style==='lotus'?'':`<circle cx="50" cy="50" r="39" fill="none" stroke="${c.mill}" stroke-width="2.4" stroke-dasharray="2.2 2.6"/>`}
      <circle cx="50" cy="50" r="34" fill="${c.band}" stroke="${c.edge}" stroke-width="1.5"/>
      <circle cx="50" cy="50" r="30" fill="${c.face}"/>
      ${at.map(([s,x,y])=>pip(s,x,y,15,false)).join('')}
      <path d="M50 42 52.4 47.6 58 50 52.4 52.4 50 58 47.6 52.4 42 50 47.6 47.6Z" fill="${c.mid}" stroke="${c.edge}" stroke-width=".8"/></svg>`;
  }
  // Back of a card: maroon with a gold lattice and a rangoli rosette
  function back(){
    sprite();
    const petals=[0,45,90,135,180,225,270,315].map(a=>`<ellipse cx="50" cy="58" rx="5" ry="12" transform="rotate(${a} 50 70)" fill="${GOLD}" opacity=".9"/>`).join('');
    return `<svg class="cardsvg" viewBox="0 0 100 140" aria-hidden="true" focusable="false">
      <rect x="4" y="4" width="92" height="132" rx="9" fill="#6e0f24"/><rect x="9" y="9" width="82" height="122" rx="6" fill="url(#ca-lattice)" stroke="${GOLD}" stroke-width="2"/>
      <circle cx="50" cy="70" r="24" fill="#6e0f24" stroke="${GOLD}" stroke-width="1.6"/>${petals}<circle cx="50" cy="70" r="6" fill="#fff3c4" stroke="${GOLDD}"/></svg>`;
  }
  return {svg,coin,back};
})();

export { CardArt };
