/* Built-in clips cover the whole authored lesson. Device voices can also read its transcript. */
const narrator = (() => {
  const synth = window.speechSynthesis;
  const picker = document.getElementById("voiceChoice");
  const preview = document.getElementById("previewVoice");
  const listen = document.getElementById("voice");
  const audio = new Audio();
  const key = voice => voice.voiceURI || voice.name;
  let selection = "", voices = [], generation = 0, timer, current, source;
  try { selection = JSON.parse(localStorage.getItem("aurora-studio-voice")) || ""; } catch { /* Private mode. */ }
  function score(voice) {
    return (/natural|neural|premium|enhanced|online/i.test(voice.name) ? 20 : 0) +
      (/^Google/i.test(voice.name) ? 8 : 0) + (/en[-_]GB/i.test(voice.lang) ? 2 : 0) + Number(voice.default);
  }
  function refresh() {
    voices = (synth?.getVoices() || []).filter(v => /^en(?:[-_]|$)/i.test(v.lang)).sort((a,b)=>score(b)-score(a));
    const automatic = voices[0]?.name || "Lesson narrator";
    picker.replaceChildren(new Option("Automatic · "+automatic,""),new Option("Lesson narrator","recorded"));
    for(const voice of voices) picker.add(new Option(voice.name+" · "+voice.lang,key(voice)));
    picker.value = selection==="recorded" || voices.some(v=>key(v)===selection) ? selection : "";
  }
  function animate(active) {
    document.getElementById("coachAvatar").contentWindow?.postMessage({type:"tutor-speaking",active},location.origin);
  }
  function stop() {
    generation++; clearTimeout(timer);
    audio.onplaying=audio.onended=audio.onerror=null;
    audio.pause();
    if(source && synth)synth.cancel();
    current=null;source=null;animate(false);
    preview.textContent="Preview voice";listen.textContent="Listen to explanation";
  }
  function play(lines,button,rate,after,onStart,onFailure,clips=[]) {
    const toggleOff=button===preview && button===source;
    stop();
    if(toggleOff || !lines.length)return;
    refresh();
    const voice=voices.find(v=>key(v)===picker.value) || voices[0];
    const status=document.getElementById(button===preview?"voiceStatus":"playStatus");
    status.textContent="";source=button;button.textContent="Stop listening";
    const token=generation;
    let started=false,usingClips=false;
    function begin() {
      if(token!==generation)return;
      clearTimeout(timer);animate(true);
      if(!started){started=true;onStart?.();}
    }
    function finish() {
      if(token!==generation)return;
      stop();after?.();
    }
    function failed() {
      if(token!==generation)return;
      stop();status.textContent="Audio could not start. Press Listen to retry. The board and transcript continue.";onFailure?.();
    }
    function clip(index) {
      if(token!==generation)return;
      if(!clips[index]){failed();return}
      audio.src="narration/"+clips[index]+".mp3";
      audio.playbackRate=rate;
      audio.onplaying=begin;
      audio.onended=()=>{if(index+1<clips.length)clip(index+1);else finish()};
      audio.onerror=failed;
      audio.play().catch(failed);
    }
    function useClips() {
      if(token!==generation || usingClips)return;
      usingClips=true;clearTimeout(timer);
      if(current){current.onerror=current.onend=current.onstart=null;synth?.cancel()}
      clip(0);
    }
    if(!voice || picker.value==="recorded" || typeof window.SpeechSynthesisUtterance!=="function"){useClips();return}
    current=new SpeechSynthesisUtterance(lines.join(" "));
    current.voice=voice;current.lang=voice.lang;current.rate=rate;
    current.onstart=begin;current.onend=finish;current.onerror=useClips;
    timer=setTimeout(useClips,2500);
    try {synth.speak(current)} catch {useClips()}
  }
  picker.onchange=()=>{
    stop();selection=picker.value;
    try {localStorage.setItem("aurora-studio-voice",JSON.stringify(selection))} catch { /* In-memory choice still works. */ }
  };
  synth?.addEventListener?.("voiceschanged",refresh);
  window.addEventListener("pagehide",stop);
  refresh();
  return {stop,play};
})();
