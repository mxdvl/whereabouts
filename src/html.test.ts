import { equal } from "node:assert/strict";
import { test } from "node:test";
import { html, raw } from "./html.ts";

test("interpolated values are escaped", () => {
  equal(html`<p>${"<script>alert(1)</script>"}</p>`.text, "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>");
  equal(html`<a title="${'" onmouseover="x'}">`.text, '<a title="&quot; onmouseover=&quot;x">');
});

test("raw and nested html are not escaped; arrays join", () => {
  equal(html`<div>${raw("<svg/>")}</div>`.text, "<div><svg/></div>");
  equal(html`<ul>${["a", "<b>"].map((x) => html`<li>${x}</li>`)}</ul>`.text, "<ul><li>a</li><li>&lt;b&gt;</li></ul>");
  equal(html`${null}${undefined}${false}${0}`.text, "0");
});
