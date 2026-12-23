import {formatBridge, sampleSource} from './formats.mjs';
import {checkFile, deliver, fileFor, plan, processChat} from './flow.mjs';

const $ = id => document.getElementById(id);
const source = $('source');
const config = $('provider');
const key = $('key');
let provider = 'ollama', personalKey = '', job = null, result = null, cache = [], revision = 0;
const modelName = () => provider === 'ollama' ? 'Gemma 4 31B' : 'OpenAI · My key';

function show(screen) {
  for (const id of ['compose','working','done']) $(id).hidden = id !== screen;
  $('settings').disabled = screen === 'working';
  document.body.classList.toggle('running', screen === 'working');
}

function message(text='') {
  $('error').textContent = text;
  $('error').hidden = !text;
}

function count() {
  const value = source.value;
  const demo = value === sampleSource;
  const calls = plan(value).length - cache.length;
  $('count').textContent = demo ? 'Example' : value ? value.length.toLocaleString('en-US') + ' characters' : '';
  $('clear').hidden = !value;
  $('hint').hidden = !!value;
  $('usage').textContent = demo ? 'Example · No AI calls' : 'Copies the handoff to your clipboard';
  const destination = provider === 'openai' ? 'OpenAI' : 'Ollama Cloud';
  $('privacy').textContent = demo ? 'This prepared handoff stays on your device.' :
    (calls > 1 || cache.length ? calls + (calls === 1 ? ' call' : ' calls') + ' to ' + destination + ' remaining. ' : 'Sent to ' + destination + ' on handoff. ') + 'Remove private details first.';
  $('go').querySelector('span').textContent = cache.length ? 'Resume' : 'Hand off';
  if (result) {
    $('usage').textContent = 'Handoff ready';
    $('privacy').textContent = 'Edit the text to make a new one.';
    $('go').querySelector('span').textContent = 'Copy handoff';
  }
}

function resetOutput() {
  result = null;
  $('output').value = $('project').textContent = $('method').textContent = '';
  $('copyNotice').textContent = '';
}

function changed() {
  revision++;
  cache = [];
  message();
  resetOutput();
  count();
}
source.oninput = changed;
function enter(text) {
  source.value = text;
  changed();
  source.focus();
  source.setSelectionRange(0,0);
  source.scrollTop = 0;
}
$('sample').onclick = () => {
  if (source.value.trim() && source.value !== sampleSource && !confirm('Replace your current text with the example?')) return;
  enter(sampleSource);
};
$('clear').onclick = () => enter('');
$('upload').onclick = () => $('file').click();
$('file').onchange = event => { loadFiles([...event.target.files]); event.target.value = ''; };
async function loadFiles(files) {
  if (!files.length || job) return;
  if (files.length > 1) return message('Add one text or Markdown file at a time.');
  const before = revision;
  try {
    const file = files[0];
    const text = checkFile(file.name, await file.arrayBuffer());
    if (before !== revision || job) return;
    if (source.value.trim() && source.value !== sampleSource && !confirm('Replace your current conversation with this file?')) return;
    enter(text);
  } catch (error) { message(error.message || 'This file could not be opened.'); }
}
const paper = $('paper');
for (const name of ['dragover','drop']) document.addEventListener(name, event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  paper.classList.toggle('drop', name === 'dragover' && !$('compose').hidden);
  if (name === 'drop' && !$('compose').hidden) loadFiles([...event.dataTransfer.files]);
});
document.ondragleave = event => { if (!event.relatedTarget) paper.classList.remove('drop'); };

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('.close').onclick = () => dialog.close();
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
}
$('guide').onclick = () => $('about').showModal();
$('privacyLink').onclick = () => $('data').showModal();
function keyState() {
  key.required = config.elements.model.value === 'openai';
  $('keyRow').hidden = key.disabled = !key.required;
  key.setCustomValidity('');
}
$('settings').onclick = () => {
  config.elements.model.value = provider;
  key.value = personalKey;
  keyState();
  $('model').showModal();
};
config.onchange = keyState;
key.oninput = keyState;
$('model').onclose = () => { key.value = ''; };
config.onsubmit = event => {
  event.preventDefault();
  const next = config.elements.model.value;
  const token = next === 'openai' ? key.value.trim() : '';
  if (next === 'openai' && !/^sk-[\w-]{12,500}$/.test(token)) {
    key.setCustomValidity('Enter your full OpenAI API key beginning with sk-.');
    key.reportValidity();
    return;
  }
  if (next !== provider || token !== personalKey) cache = [];
  personalKey = token;
  provider = next;
  $('modelName').textContent = modelName();
  $('model').close();
  count();
};

async function request(text, signal) {
  const headers = {'Content-Type':'application/json','X-Bridge-Provider':provider};
  if (provider === 'openai') headers.Authorization = 'Bearer ' + personalKey;
  let response, data;
  try {
    response = await fetch('/api/bridge', {
      method:'POST', redirect:'error', cache:'no-store', headers, body:JSON.stringify({source:text}),
      signal: AbortSignal.any([signal, AbortSignal.timeout(114000)])
    });
    data = await response.json();
  } catch {
    throw Error('The connection was interrupted. Your text is still here. Try again.');
  }
  if (!response.ok) throw Error(data?.error || 'Could not finish the handoff. Try again.');
  return data;
}

function showResult(copied) {
  $('outcome').textContent = copied ? 'Ready to paste.' : 'Your handoff is ready.';
  $('instruction').textContent = copied ? 'Copied. Paste it into a new AI chat to continue.' :
    'Automatic copy was blocked. Copy the prompt or download it below.';
  $('copy').querySelector('span').textContent = copied ? 'Copy again' : 'Copy handoff';
  $('project').textContent = result.title;
  $('method').textContent = result.model === 'gemma4:31b' ? 'Gemma 4 31B' :
    result.model === 'gpt-5.4-mini' ? 'OpenAI' : result.model;
  show('done');
  $('outcome').focus({preventScroll:true});
  if (matchMedia('(max-width:760px)').matches) $('done').scrollIntoView({block:'nearest'});
}

$('stop').onclick = () => job?.abort();
$('form').onsubmit = async event => {
  event.preventDefault();
  if (job) return;
  const text = source.value;
  if (!text.trim()) {
    message('Paste a conversation, add a file or try the example first.');
    source.focus();
    return;
  }
  if (result) {
    showResult(await deliver(Promise.resolve($('output').value),navigator.clipboard,window.ClipboardItem));
    return;
  }
  job = new AbortController();
  const {signal} = job;
  message();
  show('working');
  $('stop').focus({preventScroll:true});
  try {
    const task = processChat(text, cache, chunk => request(chunk,signal), (i,n) => {
      $('status').textContent = n === 1 ? 'Finding your decisions, progress and next steps.' :
        'Reading part ' + i + ' of ' + n + '. Keep this tab open.';
    },signal).then(bridge => {
      signal.throwIfAborted();
      return {bridge,prompt:formatBridge(bridge,text)};
    });
    const copied = deliver(task.then(value => value.prompt), navigator.clipboard,window.ClipboardItem);
    const complete = await task;
    $('stop').disabled = true;
    result = complete.bridge;
    $('output').value = complete.prompt;
    showResult(await copied);
  } catch (error) {
    show('compose');
    count();
    message((signal.aborted ? 'Handoff stopped.' : error.message) +
      (cache.length ? ' Completed parts are kept in this tab. Resume without changing the chat to reuse them.' : ''));
    $('go').focus({preventScroll:true});
  } finally {
    job = null;
    $('stop').disabled = false;
  }
};
$('copy').onclick = async () => {
  if (await deliver(Promise.resolve($('output').value), navigator.clipboard, window.ClipboardItem)) {
    $('copyNotice').textContent = 'Copied to your clipboard.';
  } else {
    $('output').focus();
    $('output').select();
    $('copyNotice').textContent = 'Text selected. Use your device’s Copy command or download the file.';
  }
};
function save(type) {
  const {name,blob} = fileFor(result,source.value,type);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href),60000);
  $('files').close();
}
$('download').onclick = () => save('txt');
$('more').onclick = () => $('files').showModal();
$('markdown').onclick = () => save('md');
$('yaml').onclick = () => save('yaml');
$('back').onclick = () => {
  $('copyNotice').textContent = '';
  show('compose');
  count();
  source.focus();
};
$('restart').onclick = () => { show('compose'); enter(''); };
count();
