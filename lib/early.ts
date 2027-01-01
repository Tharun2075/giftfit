// Runs with the first HTML, before any other code. components/EarlyTaps.tsx says why and takes over from it.
export const EARLY = `(function(){var taps=[],fields=[],d=document;
function tap(e){var b=e.target.closest&&e.target.closest("button");if(!b||b.disabled)return;e.preventDefault();var i=taps.indexOf(b);if(i<0){taps.push(b);b.setAttribute("data-early","")}else if(b.hasAttribute("aria-pressed")){taps.splice(i,1);b.removeAttribute("data-early")}}
function field(e){if(e.target.tagName==="INPUT"&&fields.indexOf(e.target)<0)fields.push(e.target)}
d.addEventListener("click",tap,true);d.addEventListener("input",field,true);
window.giftfitEarly={taps:taps,fields:fields,stop:function(){d.removeEventListener("click",tap,true);d.removeEventListener("input",field,true)}}})()`;
