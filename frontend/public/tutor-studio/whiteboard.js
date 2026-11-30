/* Single-stroke glyphs let the pen follow the actual curve of every algebra symbol. */
const tutorBoard = (() => {
  const glyphs = {
    x:"M1 5 Q5 6 10 18 M10 5 Q6 12 1 18", y:"M1 5 Q3 19 10 6 M10 6 Q7 22 1 23",
    n:"M2 18 L3 6 L3 15 Q11 -2 10 17", p:"M1 23 L3 6 M3 10 Q11 0 11 9 Q11 15 3 14",
    "0":"M9 2 C1 -1 -2 17 5 18 C12 20 15 2 9 2", "1":"M2 6 L8 2 L6 18 M2 18 L10 18",
    "2":"M1 6 C4 -2 16 0 10 8 L1 18 L12 18","3":"M2 4 Q15 -1 8 8 L5 10 Q16 7 10 16 Q6 21 0 16",
    "4":"M10 1 L1 12 L13 12 M10 4 L8 19","5":"M12 2 L3 2 L2 10 Q14 6 11 15 Q7 21 1 17",
    "6":"M11 1 Q1 5 2 15 Q4 22 10 16 Q14 7 3 10","7":"M1 2 L13 2 L5 19",
    "8":"M7 9 C-3 4 6 -1 11 3 Q15 7 7 10 C-6 17 8 23 11 15 Q12 12 7 9",
    "9":"M10 10 C-2 15 0 3 8 2 Q16 1 9 14 L5 19",
    "+":"M1 10 L12 10 M7 4 L6 16","−":"M1 10 L12 10","=":"M1 7 L12 7 M1 13 L12 13",
    "÷":"M1 10 L12 10 M6 4 L7 4 M6 16 L7 16"
  };
  const svg=document.getElementById("writing"), actor=document.getElementById("coachAvatar");
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  let animation=0, gesture="idle", sequence=0;
  function pose(value){
    gesture=value; actor.contentWindow?.postMessage({type:"board-gesture",gesture:value},location.origin);
  }
  actor.addEventListener("load",()=>pose(gesture));
  function park(){actor.style.left="70%";actor.style.top="22%";}
  function cancel(){sequence++;cancelAnimationFrame(animation);pose("idle");park()}
  function display(lines,index,rate,finished,instant=false,spotlights=[]){
    cancel();const token=sequence;
    svg.replaceChildren();
    document.getElementById("eq").textContent=lines.slice(0,index+1).join(". ");
    const strokes=[], targets=[];
    for(let row=0;row<=index;row++){
      let x=26; const y=78+row*51, scale=1.62;
      for(const ch of lines[row]){
        const d=glyphs[ch];
        if(d){
          const path=document.createElementNS("http://www.w3.org/2000/svg","path");
          for(const [k,v] of Object.entries({d,transform:"translate("+x+" "+y+") scale("+scale+")",fill:"none",stroke:row===index?"#155776":"#536d73","stroke-width":1.75,"stroke-linecap":"round","stroke-linejoin":"round"}))path.setAttribute(k,v);
          svg.append(path);
          if(spotlights.includes(row) && ch==="y")targets.push({path,x:x+9,y:y+13});
          if(row===index){const length=path.getTotalLength();path.style.strokeDasharray=length;path.style.strokeDashoffset=length;strokes.push({path,length,x,y,scale})}
        }
        x+=ch===" "?10:24;
      }
    }
    const total=strokes.reduce((n,s)=>n+s.length,0);
    const duration=instant||reduced.matches?0:Math.min(3900,Math.max(1550,total*10))/rate;
    const start=performance.now();
    let mode="";
    const lead=duration?targets.length*680/rate:0;
    function frame(now){
      if(token!==sequence)return;
      const elapsed=now-start;
      const pointing=elapsed<lead;
      const nextMode=pointing?"point":"write";
      if(mode!==nextMode){mode=nextMode;pose(mode)}
      if(pointing){
        const selected=Math.min(targets.length-1,Math.floor(elapsed*rate/680));
        for(const [j,t] of targets.entries()){
          t.path.setAttribute("stroke",j<=selected?"#b75229":"#536d73");
          if(j===selected && !reduced.matches){
            actor.style.left=((t.x-6)/600*100)+"%"; actor.style.top=((t.y-80)/320*100)+"%";
          }
        }
        animation=requestAnimationFrame(frame);return;
      }
      const fraction=duration?Math.min(1,(elapsed-lead)/duration):1;
      let remaining=total*fraction;
      let tip;
      for(const s of strokes){
        const covered=Math.max(0,Math.min(s.length,remaining));
        s.path.style.strokeDashoffset=s.length-covered;
        if(covered>0 || !tip){const point=s.path.getPointAtLength(covered);tip=[s.x+point.x*s.scale,s.y+point.y*s.scale]}
        remaining-=s.length;
      }
      if(tip && !reduced.matches){
        actor.style.left=((tip[0]-6)/600*100)+"%";
        actor.style.top=((tip[1]-80)/320*100)+"%";
      }
      if(fraction<1)animation=requestAnimationFrame(frame);
      else {pose("point");if(reduced.matches)park();finished?.()}
    }
    frame(start);
  }
  return {display,cancel,pose,park};
})();
