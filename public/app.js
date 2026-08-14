const statusEl = document.getElementById('status');
const chatIdEl = document.getElementById('chat-id');
const questionsArea = document.getElementById('questions-area');
const notesEl = document.getElementById('notes');
const attachmentsEl = document.getElementById('attachments');
const sendBtn = document.getElementById('send-btn');
const attachBtn = document.getElementById('attach-btn');
const filePicker = document.getElementById('file-picker');
const dropOverlay = document.getElementById('drop-overlay');
const toastEl = document.getElementById('toast');

const seenQuestionIds = new Set();
const renderedForms = new Map();
const chatId = new URLSearchParams(location.search).get('chatId')?.trim();
let pendingFiles = [];
let reconnectTimer;
let toastTimer;

function endpoint(relativePath) {
  return new URL(relativePath, location.href);
}

function websocketEndpoint() {
  const url = endpoint('ws');
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  url.search = '';
  return url;
}

function setStatus(connected, label = connected ? 'connected' : 'disconnected') {
  statusEl.textContent = label;
  statusEl.classList.toggle('status--connected', connected);
  statusEl.classList.toggle('status--disconnected', !connected);
}

function showToast(message, isError = false) {
  clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.classList.toggle('error', isError);
  toastEl.classList.remove('hidden');
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 4000);
}

async function request(relativePath, options) {
  const response = await fetch(endpoint(relativePath), options);
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      message = body.error?.message || message;
    } catch {
      // Keep the status-based message when the response is not JSON.
    }
    throw new Error(message);
  }
  return response;
}

function clearPristinePlaceholder() {
  if (questionsArea.dataset.pristine === 'yes') {
    questionsArea.innerHTML = '';
    questionsArea.dataset.pristine = 'no';
  }
}

function renderQuestionSet(data) {
  const { id, title } = data;
  const questions = data.fields || data.questions || [];
  if (data.status && data.status !== 'pending') return;
  if (seenQuestionIds.has(id)) return;
  seenQuestionIds.add(id);
  clearPristinePlaceholder();

  const form = document.createElement('form');
  form.className = 'question-set';
  form.dataset.id = id;

  if (title) {
    const h = document.createElement('h2');
    h.textContent = title;
    form.appendChild(h);
  }

  for (const q of questions) {
    const field = document.createElement('div');
    field.className = 'field';
    const fieldId = `q-${id}-${q.id}`;

    const label = document.createElement('label');
    label.textContent = q.label;
    label.htmlFor = fieldId;
    field.appendChild(label);

    let input;
    if (q.type === 'textarea') {
      input = document.createElement('textarea');
      input.placeholder = q.placeholder || '';
    } else if (q.type === 'select') {
      input = document.createElement('select');
      const blank = document.createElement('option');
      blank.value = '';
      blank.textContent = '— choose —';
      blank.disabled = true;
      blank.selected = true;
      input.appendChild(blank);
      (q.options || []).forEach((opt) => {
        const o = document.createElement('option');
        o.value = opt;
        o.textContent = opt;
        input.appendChild(o);
      });
    } else if (q.type === 'multiselect') {
      input = document.createElement('div');
      input.className = 'multiselect';
      (q.options || []).forEach((opt, i) => {
        const row = document.createElement('label');
        row.className = 'check-row';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = opt;
        cb.dataset.multiselect = q.id;
        cb.id = `${fieldId}-${i}`;
        row.appendChild(cb);
        const span = document.createElement('span');
        span.textContent = opt;
        row.appendChild(span);
        input.appendChild(row);
      });
    } else if (q.type === 'number') {
      input = document.createElement('input');
      input.type = 'number';
      input.placeholder = q.placeholder || '';
      if (q.min !== undefined) input.min = q.min;
      if (q.max !== undefined) input.max = q.max;
      if (q.step !== undefined) input.step = q.step;
    } else if (q.type === 'date') {
      input = document.createElement('input');
      input.type = 'date';
    } else if (q.type === 'file') {
      input = document.createElement('input');
      input.type = 'file';
      if (q.accept) input.accept = q.accept;
    } else {
      input = document.createElement('input');
      input.type = 'text';
      input.placeholder = q.placeholder || '';
    }

    if (input.tagName !== 'DIV') {
      input.id = fieldId;
      input.name = q.id;
      if (q.required !== false) input.required = true;
    }

    field.appendChild(input);
    form.appendChild(field);
  }

  const message = document.createElement('p');
  message.className = 'form-message';
  message.setAttribute('aria-live', 'polite');
  form.appendChild(message);

  const actions = document.createElement('div');
  actions.className = 'form-actions';

  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'secondary';
  cancel.textContent = 'Cancel';
  actions.appendChild(cancel);

  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.className = 'primary';
  submit.textContent = 'Submit answers';
  actions.appendChild(submit);
  form.appendChild(actions);
  renderedForms.set(id, { form, message });

  cancel.addEventListener('click', async () => {
    cancel.disabled = true;
    submit.disabled = true;
    message.classList.remove('error');
    message.textContent = 'Cancelling…';
    try {
      await request(`api/forms/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'user_cancelled' }),
      });
      markFormFinished(id, 'cancelled');
    } catch (err) {
      cancel.disabled = false;
      submit.disabled = false;
      message.classList.add('error');
      message.textContent = err.message;
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const answers = {};
    const files = [];
    for (const q of questions) {
      if (q.type === 'multiselect') {
        const checked = [...form.querySelectorAll(`input[data-multiselect="${q.id}"]:checked`)];
        answers[q.id] = checked.map((c) => c.value);
      } else if (q.type === 'file') {
        const inp = form.querySelector(`#q-${id}-${q.id}`);
        const f = inp && inp.files && inp.files[0];
        if (f) files.push({ fieldname: q.id, file: f });
      } else {
        const inp = form.querySelector(`#q-${id}-${q.id}`);
        answers[q.id] = inp ? inp.value : null;
      }
    }
    cancel.disabled = true;
    submit.disabled = true;
    message.classList.remove('error');
    message.textContent = 'Submitting…';
    try {
      const fd = new FormData();
      fd.append('answers', JSON.stringify(answers));
      for (const { fieldname, file } of files) fd.append(fieldname, file);
      await request(`api/forms/${encodeURIComponent(id)}/answer`, { method: 'POST', body: fd });
      markFormFinished(id, 'answered');
    } catch (err) {
      cancel.disabled = false;
      submit.disabled = false;
      message.classList.add('error');
      message.textContent = err.message;
    }
  });

  questionsArea.appendChild(form);
}

function markFormFinished(id, status) {
  const rendered = renderedForms.get(id);
  if (!rendered) return;

  rendered.form.classList.add(status);
  for (const control of rendered.form.elements) control.disabled = true;
  rendered.message.classList.remove('error');
  rendered.message.textContent = {
    answered: 'Answers submitted.',
    cancelled: 'Form cancelled.',
    expired: 'Form expired.',
  }[status] || status;
}

// ---- WebSocket ----
function connectWebSocket() {
  clearTimeout(reconnectTimer);
  setStatus(false, 'connecting');
  const socket = new WebSocket(websocketEndpoint());

  socket.addEventListener('open', () => {
    socket.send(JSON.stringify({ type: 'subscribe', chatId }));
  });
  socket.addEventListener('close', () => {
    setStatus(false);
    reconnectTimer = setTimeout(connectWebSocket, 2000);
  });
  socket.addEventListener('error', () => setStatus(false));
  socket.addEventListener('message', (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }

    if (message.event === 'subscribed') {
      setStatus(true);
      bootstrap().catch((err) => showToast(err.message, true));
    } else if (message.event === 'form:created') {
      renderQuestionSet(message.data);
    } else if (message.event === 'form:answered') {
      markFormFinished(message.data.id, 'answered');
    } else if (message.event === 'form:cancelled') {
      markFormFinished(message.data.id, 'cancelled');
    } else if (message.event === 'form:expired') {
      markFormFinished(message.data.id, 'expired');
    } else if (message.event === 'error') {
      showToast(message.data?.message || 'WebSocket error', true);
    }
  });
}

// ---- Bootstrap (catch anything queued before this tab connected) ----
async function bootstrap() {
  const response = await request(`api/bootstrap?chatId=${encodeURIComponent(chatId)}`);
  const body = await response.json();
  for (const questionSet of body.pending || []) renderQuestionSet(questionSet);
}

// ---- Attachments ----
function renderAttachments() {
  attachmentsEl.innerHTML = '';
  pendingFiles.forEach((f, i) => {
    const chip = document.createElement('span');
    chip.className = 'chip';

    if (f.type.startsWith('image/')) {
      const thumb = document.createElement('img');
      thumb.src = URL.createObjectURL(f);
      thumb.alt = f.name;
      chip.appendChild(thumb);
    }

    const name = document.createElement('span');
    name.textContent = `${f.name} (${Math.round(f.size / 1024)}KB)`;
    chip.appendChild(name);

    const x = document.createElement('button');
    x.type = 'button';
    x.textContent = '×';
    x.setAttribute('aria-label', 'remove');
    x.addEventListener('click', () => {
      pendingFiles.splice(i, 1);
      renderAttachments();
    });
    chip.appendChild(x);

    attachmentsEl.appendChild(chip);
  });
}

function addFiles(files) {
  for (const f of files) pendingFiles.push(f);
  renderAttachments();
}

// Paste (clipboard images or file objects)
window.addEventListener('paste', (e) => {
  const items = e.clipboardData?.items || [];
  const files = [];
  for (const item of items) {
    if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f) {
        const ext = (f.type.split('/')[1] || 'png').split('+')[0];
        const named = f.name
          ? f
          : new File([f], `pasted-${Date.now()}.${ext}`, { type: f.type });
        files.push(named);
      }
    }
  }
  if (files.length) {
    addFiles(files);
    e.preventDefault();
  }
});

// Drag-and-drop
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  dragDepth++;
  dropOverlay.classList.remove('hidden');
});
window.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.classList.add('hidden');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.classList.add('hidden');
  const files = [...(e.dataTransfer?.files || [])];
  if (files.length) addFiles(files);
});

// File picker
attachBtn.addEventListener('click', () => filePicker.click());
filePicker.addEventListener('change', () => {
  addFiles([...filePicker.files]);
  filePicker.value = '';
});

// Send
sendBtn.addEventListener('click', async () => {
  const note = notesEl.value.trim();
  if (!note && pendingFiles.length === 0) return;
  const fd = new FormData();
  fd.append('chatId', chatId);
  if (note) fd.append('notes', note);
  pendingFiles.forEach((f) => fd.append('files', f));

  sendBtn.disabled = true;
  const original = sendBtn.textContent;
  sendBtn.textContent = 'Sending…';
  try {
    await request('api/queue', { method: 'POST', body: fd });
    notesEl.value = '';
    pendingFiles = [];
    renderAttachments();
    sendBtn.textContent = 'Sent ✓';
    setTimeout(() => { sendBtn.textContent = original; sendBtn.disabled = false; }, 1500);
  } catch (err) {
    sendBtn.textContent = 'Retry send';
    sendBtn.disabled = false;
    showToast(err.message, true);
  }
});

// Go
if (!chatId) {
  setStatus(false, 'chatId required');
  chatIdEl.textContent = 'Missing ?chatId=…';
  questionsArea.innerHTML = '<h2>chatId is required</h2><p class="muted">Open this panel from a nanobot chat session.</p>';
  for (const control of document.querySelectorAll('button, textarea, input')) {
    control.disabled = true;
  }
} else {
  chatIdEl.textContent = chatId;
  chatIdEl.title = chatId;
  connectWebSocket();
}
