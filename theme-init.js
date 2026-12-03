// Theme und Akzentfarbe vor dem ersten Zeichnen setzen (kein Aufblitzen). Gleiche Logik wie applyAppearance() in app.js.
// Eigene Datei statt Inline-Skript, damit die Content-Security-Policy in index.html ohne 'unsafe-inline' für Skripte auskommt.
try{var d=document.documentElement,t=localStorage.getItem('theme')||'system';d.dataset.theme=(t==='dark'||(t!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches))?'dark':'light';d.dataset.accent=localStorage.getItem('accent')||'violet'}catch(e){}
