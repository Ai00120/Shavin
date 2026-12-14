'use strict';
const MONTHS=['فروردین','اردیبهشت','خرداد','تیر','مرداد','شهریور','مهر','آبان','آذر','دی','بهمن','اسفند'];
const WEEK=['شنبه','یکشنبه','دوشنبه','سه‌شنبه','چهارشنبه','پنجشنبه','جمعه'];
const OFFICIAL={ '1/1':'جشن نوروز، آغاز سال نو','1/2':'عید نوروز','1/3':'عید نوروز','1/4':'عید نوروز','1/12':'روز جمهوری اسلامی','1/13':'سیزده‌بدر، روز طبیعت','5/14':'رحلت امام خمینی','5/15':'قیام ۱۵ خرداد','11/22':'پیروزی انقلاب اسلامی','12/29':'ملی شدن صنعت نفت'};
const OBS={'2/12':'روز معلم','3/25':'بزرگداشت فردوسی','4/20':'بزرگداشت حافظ','8/24':'روز کتاب و کتاب‌خوانی','9/30':'شب یلدا','9/16':'روز دانش‌آموز','12/15':'روز درختکاری'};
const $=id=>document.getElementById(id);const faDigits=s=>String(s).replace(/\d/g,d=>'۰۱۲۳۴۵۶۷۸۹'[+d]);
const CalendarEngine=window.ShavinCalendarEngine;
if(!CalendarEngine) throw new Error('Shavin Calendar date engine failed to load.');
const g2j=CalendarEngine.gregorianToJalali,j2g=CalendarEngine.jalaliToGregorian;
const leap=CalendarEngine.isLeapJalaliYear,mlen=CalendarEngine.daysInJalaliMonth;
const wd=CalendarEngine.jalaliWeekday,key=CalendarEngine.jalaliDateKey;
const shiftMonth=CalendarEngine.shiftJalaliMonth,shiftDay=CalendarEngine.shiftJalaliDay;
let data={version:2,prefs:{theme:'dark',fa_digits:true},notes:{},events:{}};let view={year:0,month:0,selected:null,mode:'dock',editingEvent:null};let saveTimer=null;
function syncOverlayState(){post('uiState',{overlayOpen:!$('settings').classList.contains('hidden')||!$('eventModal').classList.contains('hidden')});}
function post(action,extra={}){if(window.chrome?.webview)window.chrome.webview.postMessage({protocol:1,action,...extra});}
function fmt(n){return data.prefs.fa_digits===false?String(n):faDigits(n)}function fullDate(y,m,d){return `${fmt(d)} ${MONTHS[m-1]} ${fmt(y)}`}
function getItems(y,m,d){const k=key(y,m,d),out=[];const f=OFFICIAL[`${m}/${d}`];if(f)out.push({t:f,type:'holiday'});const o=OBS[`${m}/${d}`];if(o)out.push({t:o,type:'observance'});(Array.isArray(data.events[k])?data.events[k]:[]).forEach((event,eventIndex)=>out.push({t:typeof event==='string'?event:(event.t||''),type:'mine',eventIndex}));return out;}
function hasNote(y,m,d){const value=data.notes[key(y,m,d)];return typeof value==='string'&&value.trim().length>0}
function updateClocks(){const now=new Date();const time=fmt(now.toLocaleTimeString('fa-IR',{hour:'2-digit',minute:'2-digit',hour12:false}));$('clock').textContent=time;$('fullClock').textContent=time;}
function drawWeekdays(id){
  const target=$(id);target.replaceChildren();
  WEEK.forEach((name,index)=>{const span=document.createElement('span');span.textContent=name;span.setAttribute('aria-label',name);if(index===6)span.classList.add('weekend');target.appendChild(span);});
}
function drawGrid(id){
  const target=$(id);target.replaceChildren();
  const offset=wd(view.year,view.month,1),total=mlen(view.year,view.month);
  const prev=shiftMonth(view.year,view.month,-1),next=shiftMonth(view.year,view.month,1);
  const prevLen=mlen(...prev),now=new Date(),today=g2j(now.getFullYear(),now.getMonth()+1,now.getDate());
  for(let i=0;i<42;i++){
    let y=view.year,m=view.month,d,inside=true;
    if(i<offset){d=prevLen-offset+i+1;y=prev[0];m=prev[1];inside=false;}
    else if(i>=offset+total){d=i-offset-total+1;y=next[0];m=next[1];inside=false;}
    else d=i-offset+1;
    const isToday=y===today[0]&&m===today[1]&&d===today[2];
    const selected=!!view.selected&&view.selected[0]===y&&view.selected[1]===m&&view.selected[2]===d;
    const classes=['day',inside?'':'outside',((i%7)===6?'friday':''),isToday?'today':'',selected?'selected':''].filter(Boolean);
    const [gy,gm,gd]=j2g(y,m,d),el=document.createElement('button');
    el.type='button';el.className=classes.join(' ');el.title=fullDate(y,m,d);
    el.setAttribute('aria-label',`${fullDate(y,m,d)}${isToday?'، امروز':''}${selected?'، انتخاب‌شده':''}`);
    const num=document.createElement('span');num.className='num';num.textContent=fmt(d);
    const greg=document.createElement('span');greg.className='greg';greg.textContent=fmt(gd);
    el.append(num,greg);
    if(getItems(y,m,d).length){const dot=document.createElement('i');dot.className='dot event';dot.setAttribute('aria-hidden','true');el.appendChild(dot);}
    if(hasNote(y,m,d)){const dot=document.createElement('i');dot.className='dot note';dot.setAttribute('aria-hidden','true');el.appendChild(dot);}
    el.addEventListener('click',()=>selectDate(y,m,d));
    el.addEventListener('contextmenu',e=>{e.preventDefault();selectDate(y,m,d);openEventModal();});
    target.appendChild(el);
  }
}
function render(){drawGrid('daysGrid');drawGrid('fullGrid');$('popupTitle').textContent=fullDate(...view.selected);const [gy,gm,gd]=j2g(...view.selected);let hijri='';try{hijri=new Intl.DateTimeFormat('fa-IR-u-ca-islamic-umalqura',{day:'numeric',month:'long',year:'numeric'}).format(new Date(gy,gm-1,gd));}catch{}$('popupSub').textContent=`${fmt(gy)}/${fmt(gm)}/${fmt(gd)} میلادی · ${hijri} قمری تقریبی`;$('fullTitle').textContent=fullDate(view.year,view.month,view.selected[2]);$('monthLabel').textContent=`${MONTHS[view.month-1]} ${fmt(view.year)}`;renderSelected();}
function renderSelected(){
  const [y,m,d]=view.selected,items=getItems(y,m,d),holiday=items.some(x=>x.type==='holiday');
  const summary=$('selectedSummary');summary.replaceChildren();
  const strong=document.createElement('strong');strong.textContent=fullDate(y,m,d);
  const detail=document.createElement('span');detail.className=holiday?'summary-holiday':'';
  detail.textContent=items.length?items.map(x=>x.t).join('، '):'مناسبت یا رویدادی ثبت نشده';
  summary.append(strong,detail);
  $('dayPanelTitle').textContent=fullDate(y,m,d);
  const [gy,gm,gd]=j2g(y,m,d);let hijri='';
  try{hijri=new Intl.DateTimeFormat('fa-IR-u-ca-islamic-umalqura',{dateStyle:'long'}).format(new Date(gy,gm-1,gd,12));}catch{}
  $('dayPanelSub').textContent=`${fmt(gy)}/${fmt(gm)}/${fmt(gd)} میلادی · ${hijri} قمری تقریبی`;
  const note=typeof data.notes[key(y,m,d)]==='string'?data.notes[key(y,m,d)]:'';$('noteInput').value=note;$('fullNote').value=note;
  const list=$('eventList');list.replaceChildren();
  items.forEach(item=>{
    const row=document.createElement('div');row.className='event-item';
    const label=document.createElement('span');label.textContent=item.t;row.appendChild(label);
    if(item.type==='mine'){
      const actions=document.createElement('div');actions.className='event-actions';
      const edit=document.createElement('button');edit.type='button';edit.textContent='ویرایش';edit.setAttribute('aria-label',`ویرایش ${item.t}`);
      edit.addEventListener('click',()=>openEventModal(item.eventIndex));
      const remove=document.createElement('button');remove.type='button';remove.textContent='حذف';remove.setAttribute('aria-label',`حذف ${item.t}`);
      remove.addEventListener('click',()=>{
        const mine=Array.isArray(data.events[key(y,m,d)])?data.events[key(y,m,d)]:[];mine.splice(item.eventIndex,1);
        if(!mine.length)delete data.events[key(y,m,d)];persist();render();
      });
      actions.append(edit,remove);row.appendChild(actions);
    }
    list.appendChild(row);
  });
}
function flushNote(){if(saveTimer){clearTimeout(saveTimer);saveTimer=null;}const k=key(...view.selected);const val=document.activeElement===$('fullNote')?$('fullNote').value:$('noteInput').value;if(val.trim())data.notes[k]=val;else delete data.notes[k];persist();}
function selectDate(y,m,d){if(saveTimer)flushNote();view.selected=[y,m,d];if(y!==view.year||m!==view.month){view.year=y;view.month=m;}render();}
function moveMonth(delta){if(saveTimer)flushNote();[view.year,view.month]=shiftMonth(view.year,view.month,delta);view.selected=[view.year,view.month,Math.min(view.selected[2],mlen(view.year,view.month))];render();}
function persist(){post('save',{data});$('saveState').textContent='در حال ذخیره…';$('fullSaveState').textContent='در حال ذخیره…';}
function scheduleSave(){clearTimeout(saveTimer);const k=key(...view.selected);const val=document.activeElement===$('fullNote')?$('fullNote').value:$('noteInput').value;saveTimer=setTimeout(()=>{if(val.trim())data.notes[k]=val;else delete data.notes[k];saveTimer=null;persist();renderGridOnly();},450)}
function renderGridOnly(){drawGrid('daysGrid');drawGrid('fullGrid')}
function setMode(mode){if(saveTimer)flushNote();view.mode=mode;$('dock').classList.toggle('hidden',mode==='full');$('dock').classList.toggle('popup-anchor',mode==='popup');$('popup').classList.toggle('hidden',mode!=='popup');$('full').classList.toggle('hidden',mode!=='full');post('mode',{mode});if(mode!=='dock')render();}
function openEventModal(eventIndex=null){
  const [y,m,d]=view.selected,k=key(y,m,d);view.editingEvent=Number.isInteger(eventIndex)?eventIndex:null;
  $('eventDate').textContent=fullDate(y,m,d);
  const existing=view.editingEvent===null?null:(Array.isArray(data.events[k])?data.events[k]:[])[view.editingEvent];
  $('eventTitle').value=existing?(typeof existing==='string'?existing:(existing.t||'')):'';
  $('eventModalTitle').textContent=existing?'ویرایش رویداد':'افزودن رویداد';
  $('eventSave').textContent=existing?'ذخیره تغییرات':'ذخیره رویداد';
  $('eventModal').classList.remove('hidden');syncOverlayState();$('eventTitle').focus();
}
function closeEventModal(){$('eventModal').classList.add('hidden');view.editingEvent=null;syncOverlayState();}
function saveEvent(){
  const title=$('eventTitle').value.trim();if(!title)return;
  const k=key(...view.selected);if(!Array.isArray(data.events[k]))data.events[k]=[];
  if(view.editingEvent===null)data.events[k].push({t:title});
  else {const old=data.events[k][view.editingEvent];data.events[k][view.editingEvent]=typeof old==='string'?{t:title}:{...old,t:title};}
  closeEventModal();persist();render();
}
function applyPrefs(){document.body.classList.toggle('light',data.prefs.theme==='light');$('themeSelect').value=data.prefs.theme||'dark';$('digitsToggle').checked=data.prefs.fa_digits!==false;render();}
function showSettings(){$('settings').classList.remove('hidden');syncOverlayState()}
function closeSettings(){$('settings').classList.add('hidden');syncOverlayState()}
window.receiveData=function(raw){try{const incoming=typeof raw==='string'?JSON.parse(raw):raw;data={...data,...incoming,prefs:{theme:'dark',fa_digits:true,...(incoming.prefs||{})},notes:incoming.notes||{},events:incoming.events||{}};}catch(e){console.error(e)}const now=g2j(new Date().getFullYear(),new Date().getMonth()+1,new Date().getDate());view.year=now[0];view.month=now[1];view.selected=now;applyPrefs();render();};
window.saveConfirmed=function(ok){$('saveState').textContent=ok?'ذخیره شد':'خطا در ذخیره';$('fullSaveState').textContent=ok?'ذخیره شد':'خطا در ذخیره';};
window.hostModeChanged=function(mode){view.mode=mode;$('dock').classList.toggle('hidden',mode==='full');$('dock').classList.toggle('popup-anchor',mode==='popup');$('popup').classList.toggle('hidden',mode!=='popup');$('full').classList.toggle('hidden',mode!=='full');};
$('dockBtn').onclick=()=>setMode(view.mode==='popup'?'dock':'popup');$('closeBtn').onclick=()=>setMode('dock');$('prevMonth').onclick=()=>moveMonth(-1);$('nextMonth').onclick=()=>moveMonth(1);$('openFull').onclick=()=>setMode('full');$('settingsBtn').onclick=showSettings;$('fullPopup').onclick=()=>setMode('popup');$('fullClose').onclick=()=>setMode('dock');$('fullPrev').onclick=()=>moveMonth(-1);$('fullNext').onclick=()=>moveMonth(1);$('todayBtn').onclick=()=>{if(saveTimer)flushNote();const t=g2j(new Date().getFullYear(),new Date().getMonth()+1,new Date().getDate());view.year=t[0];view.month=t[1];view.selected=t;render()};$('themeBtn').onclick=()=>{data.prefs.theme=data.prefs.theme==='light'?'dark':'light';applyPrefs();persist()};$('settingsFull').onclick=showSettings;$('settingsClose').onclick=closeSettings;$('themeSelect').onchange=e=>{data.prefs.theme=e.target.value;applyPrefs();persist()};$('digitsToggle').onchange=e=>{data.prefs.fa_digits=e.target.checked;applyPrefs();persist()};$('clearNote').onclick=()=>{$('noteInput').value='';$('fullNote').value='';scheduleSave()};$('noteInput').addEventListener('input',()=>{$('fullNote').value=$('noteInput').value;scheduleSave()});$('fullNote').addEventListener('input',()=>{$('noteInput').value=$('fullNote').value;scheduleSave()});$('addEvent').onclick=openEventModal;$('eventCancel').onclick=closeEventModal;$('eventSave').onclick=saveEvent;$('eventTitle').addEventListener('keydown',e=>{if(e.key==='Enter')saveEvent();if(e.key==='Escape')closeEventModal()});$('fullPopup').ondblclick=()=>setMode('popup');

$('settings').addEventListener('click',event=>{if(event.target===$('settings'))closeSettings();});
$('eventModal').addEventListener('click',event=>{if(event.target===$('eventModal'))closeEventModal();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){if(!$('eventModal').classList.contains('hidden'))closeEventModal();else if(!$('settings').classList.contains('hidden'))closeSettings();else setMode('dock')}else if(e.key==='PageUp')moveMonth(-1);else if(e.key==='PageDown')moveMonth(1);else if(e.key.toLowerCase()==='t'){$('todayBtn').click()}});
document.querySelectorAll('.popup-head.drag-zone').forEach(header=>{
  header.addEventListener('pointerdown',event=>{
    if(event.button!==0||event.target.closest('button,input,textarea,select,a'))return;
    post('drag');
  });
});
drawWeekdays('weekdays');drawWeekdays('fullWeekdays');updateClocks();setInterval(updateClocks,1000);post('ready');
