"use strict";
const $ = id => document.getElementById(id);
const tutors = [
  ["Orbit","The curious explorer","Finds patterns and asks you to try them."],
  ["Clover","The patient guide","Breaks a tricky idea into little steps."],
  ["Pixel","The quick thinker","Loves a shortcut and a good challenge."]
];
const chapters = [
  {
    name:"Why two clues?", phase:"Explore", icon:"≋", title:"Ten books, two shelves.",
    intro:"There are ten books in total. Move the slider. Every arrangement still has ten books, so that clue alone cannot tell us how many belong on each shelf.",
    note:"A solution is one pair that makes both clues true at the same time.",
    lines:["x + y = 10","x − y = 2"],
    cues:[
      "Call the upper shelf x and the lower shelf y. Together they hold ten books. Five and five works. Seven and three works too.",
      "Here’s our second clue. The upper shelf has two more books. Slide one book up from an even split. Six and four now fit both clues."
    ],
    tone:["Two shelves, two stories. Let’s see which pair has the receipts.","Let’s build the two clues one at a time.","First, translate each condition into its own equation."],
    next:"Watch the worked example"
  },
  {
    name:"Watch it worked", phase:"Worked example", icon:"±", title:"Where did the y go?",
    intro:"Use the same two clues. Watch what happens when we add equal quantities to equal quantities. The tutor will keep the earlier lines on the board.",
    note:"Opposite signs cancel when you add. To eliminate equal terms with the same sign, subtract one equation from the other.",
    lines:["x + y = 10","x − y = 2","2x = 12","x = 6    y = 4"],
    cues:[
      "Write the total first. The upper shelf plus the lower shelf gives ten.",
      "Line up the difference underneath. Notice the plus y in the first line and the minus y in the second.",
      "Add both sides. One y and its opposite make zero. The two x terms stay, and ten plus two is twelve. That’s why two x equals twelve.",
      "Divide twelve by two. That gives six on the upper shelf. Ten minus six leaves four on the lower shelf. Check both clues. Six plus four is ten, and six minus four is two."
    ],
    tone:["Watch y make its exit. There’s a reason it disappears.","Follow each line and its reason.","Show the elimination line before giving either value."],
    next:"Try a fresh problem"
  },
  {
    name:"Try it yourself", phase:"Skill check", icon:"✓", title:"A stop at the stationery shop.",
    intro:"A notebook and a pen cost Rs 130 together. The notebook costs Rs 30 more than the pen. Find the price of each item.",
    note:"You can draw your working on the board or replay the worked example.",
    lines:["n + p = 130","n − p = 30"],
    cues:[
      "You’re at the stationery shop now. The letters have changed, but the idea is the same. The notebook and pen together cost one hundred and thirty rupees.",
      "The notebook costs thirty rupees more than the pen. I’ll leave both clues on the board. Your turn to find the two prices."
    ],
    tone:["New scene, same detective work.","Take your time with the two clues.","Give both prices, with the larger price assigned to the notebook."],
    next:"See lesson summary"
  },
  {
    name:"Lesson summary", phase:"Recap", icon:"✓", title:"You solved both clues.",
    intro:"You translated a total and a difference into equations, eliminated one unknown, then checked the two prices.",
    note:"For another total-and-difference problem, write both relationships, eliminate, substitute, and check both originals.",
    lines:["80 + 50 = 130","80 − 50 = 30"],
    cues:["The notebook costs eighty rupees and the pen costs fifty. Their sum is one hundred and thirty.","Their difference is thirty, too. Both conditions hold, so the pair is a solution."],
    tone:["Both receipts check out.","Check each condition once more.","Substitution verifies your answer."],
    next:"Back to classroom"
  }
];
function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem("aurora-studio-"+key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem("aurora-studio-"+key, JSON.stringify(value)); } catch { /* Session continues without storage. */ }
}
function choice(key,fallback,length) {
  const value=read(key,fallback);
  return Number.isInteger(value) && value>=0 && value<length ? value : fallback;
}
const rates=[.82,.97,1.12], progressKey="teaching-v2";
let who=choice("tutor",0,3), style=choice("style",0,3), pace=choice("pace",1,3);
let progress=choice(progressKey,0,4), chapter=0, cue=0, run=0, timeout, audioOn=false;
let correct=false, hintIndex=0;
const questionHints=[
  "Try adding the two equations. What happens to plus p and minus p?",
  "Adding gives two notebooks for Rs 160. Divide by two to find one notebook.",
  "Subtract the notebook price from Rs 130 to find the pen price. Then check the difference."
];
function button(text,action,className="") {
  const element=document.createElement("button");
  element.type="button"; element.textContent=text; element.className=className; element.onclick=action; return element;
}
function cancelTeaching() {
  run++; clearTimeout(timeout); narrator.stop(); tutorBoard.cancel(); audioOn=false;
}
function view(name) {
  cancelTeaching();
  for(const id of ["home","cast","room"]) $(id).hidden=id!==name;
  $("heading").textContent={home:"Classroom studio",cast:"Choose your tutor",room:"Lesson room"}[name];
  document.querySelectorAll(".tabs button").forEach(b=>b.classList.toggle("on", b.dataset.tab===(name==="room"?"home":name)));
  window.scrollTo(0,0);
}
function updateHome() {
  const [name,role]=tutors[who];
  $("heroImg").src=$("thumb").src="tutor"+who+".webp";
  $("heroImg").alt=name+", your 3D robot tutor";
  $("name").textContent=$("coachName").textContent=name; $("role").textContent=role;
  $("style").selectedIndex=style;
  $("speed").replaceChildren(...["Slow","Normal","Fast"].map((text,i)=>{
    const b=button(text,()=>{narrator.stop();pace=i;save("pace",i);updateHome()},i===pace?"sel":"");
    b.setAttribute("aria-pressed",String(i===pace));return b;
  }));
  $("avatars").replaceChildren(...tutors.map(([name,role,description],i)=>{
    const b=button("",()=>{who=i;save("tutor",i);updateHome();view("home")},"avatar"+(i===who?" selected":""));
    b.setAttribute("aria-pressed",String(i===who));
    b.innerHTML='<img src="tutor'+i+'.webp" alt=""><div><b>'+name+'</b><span class="pill">'+(i===who?"Selected":"Choose")+'</span><br>'+role+'<p class="muted">'+description+'</p></div>';return b;
  }));
  $("cards").replaceChildren(...chapters.slice(0,3).map((c,i)=>{
    const b=button("",()=>openChapter(i),"step");b.innerHTML='<span class="icon">'+c.icon+'</span><div><small>'+c.phase+'</small><b>'+c.name+'</b></div>';return b;
  }));
  $("startText").textContent=progress===3?"Replay lesson":progress?"Resume lesson":"Start lesson";
}
function shelf() {
  const upper=Number($("split").value), lower=10-upper, difference=upper-lower;
  for(const [side,count] of [["upper",upper],["lower",lower]]){
    $(side+"Books").innerHTML='<i class="book" aria-hidden="true"></i>'.repeat(count);
    $(side+"Count").textContent=count;
  }
  $("shelfResult").textContent=upper+" + "+lower+" = 10. "+(difference===2?"Both clues fit. The upper shelf has two more.":difference===0?"The shelves are equal. Can you make the upper shelf two books fuller?":difference<0?"The upper shelf has fewer books. Move some books up.":"The upper shelf has "+difference+" more. Aim for a difference of two.");
}
function updateCue(i) {
  const c=chapters[chapter];cue=i;
  $("talk").textContent=(i===0?c.tone[style]+" ":"")+c.cues[i];
  [...$("cueButtons").children].forEach((b,j)=>b.setAttribute("aria-current",String(i===j)));
}
function playCue(i,withSound) {
  cancelTeaching();const token=run, c=chapters[chapter];audioOn=withSound;
  updateCue(i);
  let inkReady=false,voiceReady=!withSound,started=false,transitioned=false;
  function advance() {
    if(token!==run || !inkReady || !voiceReady || transitioned)return;
    transitioned=true;
    if(i+1<c.cues.length)timeout=setTimeout(()=>{if(token===run)playCue(i+1,audioOn)},audioOn?420:1700);
    else {audioOn=false;tutorBoard.pose("nod");$("voice").textContent="Replay explanation";}
  }
  function write() {
    if(started||token!==run)return;started=true;
    tutorBoard.display(c.lines,i,rates[pace],()=>{inkReady=true;advance()},false,chapter===1 && i===2?[0,1]:[]);
  }
  if(withSound){
    $("voice").textContent="Stop listening";
    narrator.play([$("talk").textContent],$("voice"),rates[pace],()=>{voiceReady=true;write();advance()},write,()=>{
      if(token!==run)return;audioOn=false;voiceReady=true;write();advance();
    }, i===0?["t"+chapter+"-"+style,"c"+chapter+"-"+i]:["c"+chapter+"-"+i]);
  } else write();
}
function openChapter(i) {
  view("room");chapter=i;
  const c=chapters[i];
  const url="avatar.html?board=1&id="+who;
  if($("coachAvatar").getAttribute("src")!==url)$("coachAvatar").src=url;
  $("stepLabel").textContent="Cambridge IGCSE Mathematics · Simultaneous equations";
  $("stepTitle").textContent=c.name;$("phase").textContent=c.phase;$("conceptTitle").textContent=c.title;
  $("explanation").textContent=c.intro;$("note").textContent=c.note;
  $("shelves").hidden=i!==0;$("form").hidden=i!==2;$("back").disabled=i===0;
  $("next").textContent=c.next;$("next").hidden=i===2&&!correct;
  $("playStatus").textContent="";$("feedback").textContent="";
  if(i===2){hintIndex=0;correct=false;$("next").hidden=true;$("answerX").value="";$("answerY").value="";}
  $("notes").replaceChildren(...c.cues.map(line=>{const li=document.createElement("li");li.textContent=line;return li}));
  $("cueButtons").replaceChildren(...c.cues.map((_,j)=>button("Line "+(j+1),()=>playCue(j,true))));
  document.querySelector(".room-nav").replaceChildren(...chapters.slice(0,3).map((item,j)=>{
    const b=button(item.phase,()=>openChapter(j));if(j===i)b.setAttribute("aria-current","step");return b;
  }));
  togglePen(false);resizeInk();shelf();
  playCue(0,true);
}
$("voice").onclick=()=>{
  if(audioOn){const n=cue;cancelTeaching();tutorBoard.display(chapters[chapter].lines,n,rates[pace],undefined,true);$("voice").textContent="Replay from this line";}
  else playCue(cue===chapters[chapter].cues.length-1?0:cue,true);
};
$("previewVoice").onclick=()=>narrator.play(["Let’s work this out together. I’ll write each clue on the board, then we’ll see how they fit."],$("previewVoice"),rates[pace],undefined,undefined,undefined,["preview"]);
$("style").onchange=e=>{style=e.target.selectedIndex;save("style",style)};
$("start").onclick=()=>openChapter(progress===3?0:progress);
$("back").onclick=()=>{if(chapter>0)openChapter(chapter-1)};
$("next").onclick=()=>{
  if(chapter===2&&!correct)return;
  if(chapter===3){updateHome();view("home");return}
  progress=Math.max(progress,chapter+1);save(progressKey,progress);updateHome();openChapter(chapter+1);
};
$("split").oninput=shelf;
$("hint").onclick=()=>{$("feedback").textContent=questionHints[Math.min(hintIndex++,questionHints.length-1)]};
$("form").oninput=()=>{correct=false;$("next").hidden=true;$("feedback").textContent=""};
$("form").onsubmit=e=>{
  e.preventDefault();
  const rawX=$("answerX").value.trim(),rawY=$("answerY").value.trim();
  const x=Number(rawX),y=Number(rawY);correct=false;
  let message;
  if(!rawX||!rawY||!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0)message="Enter two non-negative prices in rupees.";
  else if(x===80&&y===50){correct=true;message="Both clues fit. Rs 80 + Rs 50 = Rs 130, and Rs 80 − Rs 50 = Rs 30.";tutorBoard.pose("nod")}
  else if(x===50&&y===80)message="The total fits. The notebook is the more expensive item. Check which box each price belongs in.";
  else if(x+y===130)message="Your total works. Now subtract the pen price from the notebook price. The difference needs to be Rs 30.";
  else if(x-y===30)message="Your difference works. Add the two prices and compare the total with Rs 130.";
  else message="Check each clue separately. Do the two prices add to 130? Is the notebook 30 more?";
  $("feedback").textContent=message;$("next").hidden=!correct;
};
document.querySelectorAll("[data-tab]").forEach(b=>b.onclick=()=>{updateHome();view(b.dataset.tab)});

let draw=false;
const canvas=$('ink'),ctx=canvas.getContext('2d');function resizeInk(){const r=canvas.getBoundingClientRect();canvas.width=Math.max(1,Math.round(r.width*devicePixelRatio));canvas.height=Math.max(1,Math.round(r.height*devicePixelRatio))}function togglePen(v){draw=v;canvas.classList.toggle('draw',v);$('pen').classList.toggle('active',v);$('pen').setAttribute('aria-pressed',v)}$('pen').onclick=()=>togglePen(!draw);$('clear').onclick=()=>ctx.clearRect(0,0,canvas.width,canvas.height);let pointer=null;function point(e){const r=canvas.getBoundingClientRect();return [(e.clientX-r.left)*canvas.width/r.width,(e.clientY-r.top)*canvas.height/r.height]}canvas.onpointerdown=e=>{if(!draw||pointer!==null)return;pointer=e.pointerId;canvas.setPointerCapture(pointer);ctx.beginPath();ctx.lineWidth=3*devicePixelRatio;ctx.strokeStyle='#e36231';ctx.lineCap='round';ctx.moveTo(...point(e))};canvas.onpointermove=e=>{if(e.pointerId===pointer){ctx.lineTo(...point(e));ctx.stroke()}};canvas.onpointerup=canvas.onpointercancel=()=>{pointer=null};if(location.pathname.startsWith('/tutor-studio/'))$('returnLink').hidden=false;

updateHome();view('home');
