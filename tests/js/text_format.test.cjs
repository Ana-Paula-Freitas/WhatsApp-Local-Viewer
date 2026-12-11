// Tests for static/js/text-format.js. Run with: node --test tests/js/*.test.cjs
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const { formatMessageText: format } = require(path.join(__dirname, "..", "..", "static", "js", "text-format.js"));

test("bold, italic, strikethrough and nesting", () => {
  assert.equal(format("*oi* _tudo_ ~bem~?"), "<strong>oi</strong> <em>tudo</em> <s>bem</s>?");
  assert.equal(format("*_ambos_*"), "<strong><em>ambos</em></strong>");
  assert.equal(format("isso é *muito* importante."), "isso é <strong>muito</strong> importante.");
});

test("markers inside words or with spaces stay literal", () => {
  assert.equal(format("2*3*4 e snake_case_name"), "2*3*4 e snake_case_name");
  assert.equal(format("* não é negrito *"), "* não é negrito *");
  assert.equal(format("*duas\nlinhas*"), "*duas\nlinhas*");
});

test("code spans and monospace blocks are not formatted inside", () => {
  assert.equal(format("use `a_b_c` aqui"), 'use <code class="wa-code">a_b_c</code> aqui');
  assert.equal(format("```\n*literal*\n```"), '<code class="wa-mono">*literal*</code>');
});

test("links keep underscores and get safe, escaped hrefs", () => {
  assert.equal(
    format("veja https://ex.com/a_b_c_ agora"),
    'veja <a class="message-link" href="https://ex.com/a_b_c" target="_blank" rel="noopener noreferrer">https://ex.com/a_b_c</a>_ agora'
  );
  const html = format('https://x.com/"onmouseover="alert(1)');
  assert.ok(!html.includes('"onmouseover'), html);
  assert.equal(format("*https://ex.com*"), '<strong><a class="message-link" href="https://ex.com" target="_blank" rel="noopener noreferrer">https://ex.com</a></strong>');
});

test("html is escaped and mentions resolve", () => {
  assert.equal(format("<b>x</b> & 'y'"), "&lt;b&gt;x&lt;/b&gt; &amp; &#39;y&#39;");
  assert.equal(
    format("oi @5511999", [{ token: "@5511999", label: "Ana", jid: "5511999@s.whatsapp.net" }]),
    'oi <button type="button" class="mention-link message-mention" data-sender-jid="5511999@s.whatsapp.net">@Ana</button>'
  );
  assert.equal(format('"*aspas*"'), "&quot;<strong>aspas</strong>&quot;");
});
