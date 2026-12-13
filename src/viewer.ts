export const filters = `
const query = document.querySelector("input");
const buttons = document.querySelectorAll("button");
function update() {
  const selected = document.querySelector('[aria-pressed="true"]').dataset.filter;
  const needle = query.value.trim().toLowerCase();
  let visible = 0;
  for (const item of document.querySelectorAll(".case")) {
    item.hidden = !item.classList.contains(selected) || !item.textContent.toLowerCase().includes(needle);
    if (!item.hidden) visible++;
  }
  document.querySelector("#empty").hidden = visible !== 0;
}
for (const button of buttons) button.addEventListener("click", () => {
  for (const option of buttons) option.setAttribute("aria-pressed", String(button === option));
  update();
});
query.addEventListener("input", update);
`;

export const css = `
* { box-sizing:border-box }
:root { --ink:#132f2c; --muted:#546966; --edge:#dce4df; --red:#9f3025; --pink:#fff0eb; --green:#116345 }
body { margin:0; color:var(--ink); background:#f6f8f6; font:15px/1.5 system-ui,sans-serif }
header { background:var(--ink); color:#fff }
header div,main { width:min(1080px,93%); margin:auto }
header div,nav,.overview,summary,.bars { display:flex; align-items:center }
header div { height:64px; font-size:19px; font-weight:650; letter-spacing:-.7px }
header svg { width:42px; margin-right:6px }
header span { margin-left:auto; color:#c0d3ca; letter-spacing:.25px; font:13px ui-monospace,monospace }
main { padding-bottom:50px }
.overview { justify-content:space-between; margin:40px 0 32px }
h1 { margin:0; font:600 clamp(28px,4vw,40px)/1.2 system-ui,sans-serif; letter-spacing:-1.6px }
p { color:var(--muted); margin:6px 0 }
.bars { gap:3px; width:34%; justify-content:flex-end }
.bars div { flex:1; max-width:32px; height:36px; border-radius:4px; background:#279769 }
.bars .bad { background:#e66a4e }
nav { gap:4px; flex-wrap:wrap; margin-bottom:16px }
button,input { font:inherit; font-size:14px; border-radius:8px; padding:8px 13px; color:inherit }
button { background:none; border:0; cursor:pointer; font-weight:550 }
button:hover,summary:hover { background:#edf3ef }
button[aria-pressed=true] { color:white; background:var(--ink) }
input { margin-left:auto; border:1px solid #bdccc3 }
.case { background:white; border:1px solid var(--edge); border-radius:12px; margin:10px 0; overflow:hidden }
summary { gap:16px; padding:17px 20px; cursor:pointer; list-style:none; overflow-wrap:anywhere }
summary::-webkit-details-marker { display:none }
summary b { flex:1; font-weight:600 }
.arrow { font-size:20px; line-height:1 }
[open] > summary .arrow { transform:rotate(180deg) }
.badge, h3 { font:bold 11px/1.4 ui-monospace,monospace; text-transform:uppercase; letter-spacing:1.2px }
.badge { padding:4px 8px; color:var(--green); background:#e0f6e8; border-radius:5px }
.fail .badge,.issue { background:var(--pink); color:var(--red) }
.issue { padding:9px 14px; margin-bottom:8px; border-radius:6px; font-size:14px }
.metric,.meta,code { font:12px/1.5 ui-monospace,monospace; color:var(--muted) }
.metric { text-align:right; min-width:90px }
.body { padding:20px; overflow-wrap:anywhere; border-top:1px solid var(--edge) }
h3 { margin:16px 0 8px; color:var(--muted) }
pre { margin:0; padding:12px; border-radius:7px; background:#f3f6f4; white-space:pre-wrap; font:13px/1.55 ui-monospace,monospace }
.pair { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:22px }
.answer { font:inherit; min-height:80px }
mark { color:inherit; background:#ffd7ca }
section + section mark { background:#baf1ce }
.meta { margin:12px 0 }
.step { border-top:1px solid var(--edge) }
.step summary { font-size:14px; padding:10px 4px; gap:9px }
.step summary:before { content:"+"; color:var(--green) }
.step[open] summary:before { content:"−" }
@media(max-width:680px) {
  .pair { grid-template-columns:minmax(0,1fr); gap:4px }
  .metric,.bars { display:none }
  input { width:100%; margin-top:8px }
  summary,.body { padding:14px }
  header span { font-size:11px }
  .overview { margin:26px 0 }
}
`;
