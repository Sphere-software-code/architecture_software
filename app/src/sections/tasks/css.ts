// The board's own styles, as the old tasks page had them in a <style> block (the shared stylesheet doesn't have them).
export const TASKS_CSS = `
.board{display:grid;grid-template-columns:repeat(5,minmax(178px,1fr));gap:12px;overflow-x:auto;padding-bottom:4px}
.board .col{max-height:64vh;overflow-y:auto}
.col{background:var(--fill);border-radius:10px;padding:10px}
.col h3{font-size:13px;font-weight:600;margin:2px 4px 10px;color:var(--fg);display:flex;align-items:center;gap:7px}
.col h3::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--line-strong);flex:none}
.board .col:nth-child(1) h3::before{background:var(--wait)}.board .col:nth-child(2) h3::before{background:var(--ok)}
.board .col:nth-child(3) h3::before{background:#6F8BD6}.board .col:nth-child(4) h3::before{background:var(--accent)}
.board .col:nth-child(5) h3::before{background:var(--muted)}
.tcard{display:block;background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin-bottom:8px;color:inherit;text-decoration:none;
box-shadow:var(--shadow);font-size:14px;line-height:1.4;transition:box-shadow .15s,border-color .15s}
.tcard b{color:var(--muted);font-family:var(--font-mono);font-size:12px;font-weight:500;margin-right:4px}
.tcard:hover{box-shadow:var(--shadow-up);border-color:var(--line-strong)}
.tcard .meta{font-size:12.5px;color:var(--muted);margin-top:4px}
.tcard .wait{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:500;color:var(--wait);background:var(--wait-soft);border-radius:999px;padding:1px 8px;margin-top:6px}
.tcard .wait::before{content:"";width:5px;height:5px;border-radius:50%;background:currentColor}
.tcard[draggable]{cursor:grab}.tcard.dragging{opacity:.45}
.col.over{outline:2px dashed var(--accent);outline-offset:-2px;background:var(--accent-soft)}
.refuse{display:none;font-size:12px;color:var(--late);margin:-4px 4px 8px}
.drag-waiting .col[data-started] .refuse{display:block}
.drag-waiting .col[data-started]{background:var(--late-soft)}
.cancel-zone{margin-top:12px;min-height:48px;border:1px dashed var(--line-strong);background:transparent}
.cancel-zone h3::before{display:none}
.prereq-pick{max-height:230px;overflow-y:auto;border:1px solid var(--line-strong);border-radius:8px;background:var(--surface);padding:8px 12px;columns:2 300px;margin-top:6px}
.prereq-pick label{flex-direction:row;align-items:baseline;gap:8px;font-size:14px;font-weight:400;color:var(--fg);padding:3px 0;break-inside:avoid}
.prereq-pick input{width:auto}
.st{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:500;padding:2px 8px;border-radius:999px;background:var(--fill);color:var(--muted);white-space:nowrap;vertical-align:middle}
.st::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.st.ready,.st.verified{background:var(--ok-soft);color:var(--ok)}.st.waiting{background:var(--wait-soft);color:var(--wait)}
.st.confirmed,.st.in_progress{background:var(--accent-soft);color:var(--accent)}.st.cancelled{text-decoration:line-through}
.moves{display:flex;flex-wrap:wrap;gap:6px}
`;
