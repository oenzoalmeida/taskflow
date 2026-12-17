const API = '';
const $ = (id) => document.getElementById(id);

const authView = $('authView');
const taskView = $('taskView');
const authForm = $('authForm');
const nameInput = $('nameInput');
const emailInput = $('emailInput');
const passwordInput = $('passwordInput');
const passwordHint = $('passwordHint');
const authSubmit = $('authSubmit');
const authMessage = $('authMessage');
const loginTab = $('loginTab');
const registerTab = $('registerTab');
const resendButton = $('resendButton');
const logoutButton = $('logoutButton');
const adminButton = $('adminButton');
const userArea = $('userArea');
const adminArea = $('adminArea');
const backToTasks = $('backToTasks');
const welcomeText = $('welcomeText');
const taskForm = $('taskForm');
const taskInput = $('taskInput');
const taskFormSubmit = taskForm.querySelector('button[type="submit"]');
const taskList = $('taskList');
const loadingState = $('loadingState');
const taskError = $('taskError');
const emptyState = $('emptyState');
const totalTasksElement = $('totalTasks');
const totalTasksLabelElement = $('totalTasksLabel');
const completedTasksLabelElement = $('completedTasksLabel');
const completedTasksElement = $('completedTasks');
const progressNumber = $('progressNumber');
const filterButtons = document.querySelectorAll('.filter[data-filter]');
const deleteAccountButton = $('deleteAccountButton');
const accountButton = $('accountButton');
const accountArea = $('accountArea');
const backFromAccount = $('backFromAccount');
const deleteDialog = $('deleteDialog');
const deleteConfirmInput = $('deleteConfirmInput');
const deleteConfirm = $('deleteConfirm');
const deleteCancel = $('deleteCancel');
const deleteDialogMessage = $('deleteDialogMessage');
const passwordView = $('passwordView');
const passwordForm = $('passwordForm');
const currentPasswordInput = $('currentPasswordInput');
const newPasswordInput = $('newPasswordInput');
const confirmPasswordInput = $('confirmPasswordInput');
const passwordSubmit = $('passwordSubmit');
const passwordMessage = $('passwordMessage');

let mode = 'login';
let verificationRegistration = false;
let user = null;
let tasks = [];
let currentFilter = 'all';

async function api(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'Não foi possível concluir a operação');
    error.code = data.code;
    if (error.code === 'MUST_CHANGE_PASSWORD' && user) {
      user.must_change_password = true;
      showPasswordView();
    }
    throw error;
  }
  return data;
}

function showTaskError(message) {
  taskError.textContent = message;
  taskError.classList.remove('hidden');
}

function clearTaskError() {
  taskError.classList.add('hidden');
  taskError.textContent = '';
}

function setMode(next, { preserveMessage = false } = {}) {
  mode = next;
  const register = mode === 'register';
  loginTab.classList.toggle('active', !register);
  registerTab.classList.toggle('active', register);
  nameInput.classList.toggle('hidden', !register);
  const emailOnly = register && verificationRegistration;
  passwordInput.classList.toggle('hidden', emailOnly);
  passwordInput.disabled = emailOnly;
  passwordInput.required = !emailOnly;
  passwordInput.closest('.pw-field')?.classList.toggle('hidden', emailOnly);
  passwordHint.classList.toggle('hidden', !register);
  passwordHint.textContent = emailOnly
    ? 'Você vai definir a senha pelo link que chegar no seu e-mail.'
    : 'Use pelo menos 12 caracteres.';
  resendButton.classList.toggle('hidden', !verificationRegistration || register);
  passwordInput.autocomplete = register ? 'new-password' : 'current-password';
  authSubmit.textContent = register ? 'Criar conta' : 'Entrar';
  if (!preserveMessage) authMessage.textContent = '';
}

loginTab.addEventListener('click', () => setMode('login'));
registerTab.addEventListener('click', () => setMode('register'));

authForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  authMessage.textContent = '';
  authSubmit.disabled = true;
  try {
    const body = { email: emailInput.value.trim() };
    if (mode === 'register') body.name = nameInput.value.trim();
    if (mode !== 'register' || !verificationRegistration) body.password = passwordInput.value;
    const data = await api(`/api/auth/${mode === 'register' ? 'register' : 'login'}`, { method: 'POST', body: JSON.stringify(body) });
    if (data.verification) {
      // Verificação de e-mail ativa: não há sessão até confirmar. Resposta igual para e-mail novo ou já cadastrado.
      verificationRegistration = true;
      passwordInput.value = '';
      setMode('login');
      authMessage.textContent = data.message;
      return;
    }
    user = data.user;
    await enterApp();
  } catch (error) {
    authMessage.textContent = error.message;
    resendButton.classList.toggle('hidden', !verificationRegistration && error.code !== 'EMAIL_NOT_VERIFIED');
  } finally {
    authSubmit.disabled = false;
  }
});

async function enterApp() {
  authView.classList.add('hidden');
  if (user.must_change_password) return showPasswordView();
  passwordView.classList.add('hidden');
  taskView.classList.remove('hidden');
  welcomeText.textContent = `Olá, ${user.name}. Organize suas tarefas e acompanhe seu progresso.`;
  adminButton.classList.toggle('hidden', user.role !== 'ADMIN');
  userArea.classList.remove('hidden');
  adminArea.classList.add('hidden');
  accountArea.classList.add('hidden');
  await loadTasks();
}

resendButton.addEventListener('click', async () => {
  resendButton.disabled = true;
  try {
    const data = await api('/api/auth/resend-verification', { method: 'POST', body: JSON.stringify({ email: emailInput.value.trim() }) });
    authMessage.textContent = data.message;
  } catch (error) {
    authMessage.textContent = error.message;
  } finally {
    resendButton.disabled = false;
  }
});

// Abrir o link só mostra o formulário. A ativação depende de um envio explícito
// com a senha escolhida pela pessoa que recebeu o link.
function prepareEmailConfirmation() {
  let token = new URLSearchParams(location.search).get('verificar');
  if (!token) return false;
  verificationRegistration = true;
  history.replaceState(null, '', location.pathname);
  const view = $('emailConfirmView');
  const form = $('emailConfirmForm');
  const password = $('emailConfirmPassword');
  const repeated = $('emailConfirmPasswordAgain');
  const message = $('emailConfirmMessage');
  const submit = $('confirmEmailButton');
  const back = $('emailConfirmBack');
  authView.classList.add('hidden');
  view.classList.remove('hidden');
  password.focus();
  function returnToLogin(note = '') {
    token = '';
    form.reset();
    view.classList.add('hidden');
    setMode('login');
    authView.classList.remove('hidden');
    authMessage.textContent = note;
    emailInput.focus();
  }
  back.addEventListener('click', () => returnToLogin(), { once: true });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled || !token) return;
    if (password.value !== repeated.value) {
      message.textContent = 'As senhas não conferem.';
      repeated.focus();
      return;
    }
    submit.disabled = true;
    back.disabled = true;
    message.textContent = '';
    try {
      const data = await api('/api/auth/verify-email', {
        method: 'POST', body: JSON.stringify({ token, password: password.value })
      });
      returnToLogin(data.message);
    } catch (error) {
      message.textContent = error.message;
    } finally {
      submit.disabled = false;
      back.disabled = false;
    }
  });
  return true;
}

async function restoreSession() {
  if (prepareEmailConfirmation()) return;
  void api('/api/auth/registration-options').then(data => {
    verificationRegistration = data.emailVerification === true;
    setMode(mode, { preserveMessage: true });
  }).catch(() => {});
  try {
    const data = await api('/api/auth/me');
    user = data.user;
    await enterApp();
  } catch {
    authView.classList.remove('hidden');
  }
}

function showPasswordView() {
  taskView.classList.add('hidden');
  passwordView.classList.remove('hidden');
  passwordMessage.textContent = '';
}

passwordForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  passwordMessage.textContent = '';
  if (newPasswordInput.value !== confirmPasswordInput.value) {
    passwordMessage.textContent = 'A confirmação não confere com a nova senha.';
    return;
  }
  passwordSubmit.disabled = true;
  try {
    const data = await api('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ current_password: currentPasswordInput.value, new_password: newPasswordInput.value }) });
    user = data.user;
    currentPasswordInput.value = '';
    newPasswordInput.value = '';
    confirmPasswordInput.value = '';
    await enterApp();
  } catch (error) {
    passwordMessage.textContent = error.message;
  } finally {
    passwordSubmit.disabled = false;
  }
});

async function logoutToAuth() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
  user = null;
  tasks = [];
  authView.classList.remove('hidden');
  taskView.classList.add('hidden');
  passwordView.classList.add('hidden');
  emailInput.value = '';
  passwordInput.value = '';
}

logoutButton.addEventListener('click', logoutToAuth);
$('passwordLogout').addEventListener('click', logoutToAuth);

async function loadTasks() {
  loadingState.classList.remove('hidden');
  emptyState.classList.add('hidden');
  clearTaskError();
  try {
    const data = await api('/api/tasks');
    tasks = data.tasks.map(task => ({ id: task.id, text: task.title, completed: task.completed }));
    renderTasks();
  } catch (error) {
    tasks = [];
    renderTasks();
    emptyState.classList.add('hidden');
    showTaskError(`${error.message} Recarregue a página para tentar novamente.`);
  } finally {
    loadingState.classList.add('hidden');
  }
}

taskForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const title = taskInput.value.trim();
  if (!title) return;
  taskFormSubmit.disabled = true;
  clearTaskError();
  try {
    await api('/api/tasks', { method: 'POST', body: JSON.stringify({ title }) });
    taskInput.value = '';
    await loadTasks();
    taskInput.focus();
  } catch (error) {
    showTaskError(error.message);
  } finally {
    taskFormSubmit.disabled = false;
  }
});

async function saveTaskTitle(task, newTitle) {
  clearTaskError();
  await api(`/api/tasks/${task.id}`, { method: 'PATCH', body: JSON.stringify({ title: newTitle }) });
  await loadTasks();
}

function startTaskEdit(li, task) {
  li.innerHTML = '';
  const form = document.createElement('form');
  form.className = 'task-edit-form';
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'task-edit-input';
  input.value = task.text;
  input.maxLength = 240;
  input.required = true;
  input.setAttribute('aria-label', `Novo título da tarefa: ${task.text}`);
  const save = document.createElement('button');
  save.type = 'submit';
  save.className = 'edit-button';
  save.textContent = 'Salvar';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'edit-button';
  cancel.textContent = 'Cancelar';
  cancel.addEventListener('click', () => renderTasks());
  form.append(input, save, cancel);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const title = input.value.trim();
    if (!title) {
      showTaskError('Informe uma tarefa válida.');
      return;
    }
    if (title === task.text) {
      renderTasks();
      return;
    }
    save.disabled = true;
    try {
      await saveTaskTitle(task, title);
    } catch (error) {
      showTaskError(error.message);
      save.disabled = false;
    }
  });
  li.appendChild(form);
  input.focus();
  input.select();
}

async function toggleTask(id, completed) {
  clearTaskError();
  try {
    await api(`/api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify({ completed: !completed }) });
    await loadTasks();
  } catch (error) {
    showTaskError(error.message);
  }
}

async function deleteTask(id) {
  clearTaskError();
  try {
    await api(`/api/tasks/${id}`, { method: 'DELETE' });
    await loadTasks();
  } catch (error) {
    showTaskError(error.message);
  }
}

function renderTasks() {
  taskList.innerHTML = '';
  const filtered = tasks.filter(task => currentFilter === 'pending' ? !task.completed : currentFilter === 'completed' ? task.completed : true);
  filtered.forEach(task => {
    const li = document.createElement('li');
    li.className = `task-item${task.completed ? ' completed' : ''}`;
    const checkbox = document.createElement('button');
    checkbox.className = 'task-checkbox';
    checkbox.textContent = task.completed ? '✓' : '';
    checkbox.setAttribute('aria-label', task.completed ? 'Marcar tarefa como pendente' : 'Marcar tarefa como concluída');
    checkbox.setAttribute('aria-pressed', String(task.completed));
    checkbox.addEventListener('click', () => toggleTask(task.id, task.completed));
    const text = document.createElement('span');
    text.className = 'task-text';
    text.textContent = task.text;
    const edit = document.createElement('button');
    edit.className = 'edit-button';
    edit.textContent = 'Editar';
    edit.setAttribute('aria-label', `Editar tarefa: ${task.text}`);
    edit.addEventListener('click', () => startTaskEdit(li, task));
    const remove = document.createElement('button');
    remove.className = 'delete-button';
    remove.textContent = 'Excluir';
    remove.setAttribute('aria-label', `Excluir tarefa: ${task.text}`);
    remove.addEventListener('click', () => deleteTask(task.id));
    li.append(checkbox, text, edit, remove);
    taskList.appendChild(li);
  });
  const completed = tasks.filter(task => task.completed).length;
  totalTasksElement.textContent = tasks.length;
  totalTasksLabelElement.textContent = pluralPt(tasks.length, 'tarefa', 'tarefas');
  completedTasksElement.textContent = completed;
  completedTasksLabelElement.textContent = pluralPt(completed, 'concluída', 'concluídas');
  progressNumber.textContent = `${tasks.length ? Math.round((completed / tasks.length) * 100) : 0}%`;
  emptyState.classList.toggle('hidden', filtered.length > 0);
}

filterButtons.forEach(button => button.addEventListener('click', () => {
  filterButtons.forEach(item => {
    item.classList.remove('active');
    item.setAttribute('aria-pressed', 'false');
  });
  button.classList.add('active');
  button.setAttribute('aria-pressed', 'true');
  currentFilter = button.dataset.filter;
  renderTasks();
}));

accountButton.addEventListener('click', () => {
  userArea.classList.add('hidden');
  adminArea.classList.add('hidden');
  accountArea.classList.remove('hidden');
});

backFromAccount.addEventListener('click', () => {
  accountArea.classList.add('hidden');
  userArea.classList.remove('hidden');
});

function closeDeleteDialog() {
  deleteDialog.classList.add('hidden');
  deleteConfirmInput.value = '';
  deleteConfirm.disabled = true;
  deleteDialogMessage.textContent = '';
  deleteAccountButton.focus();
}

deleteAccountButton.addEventListener('click', () => {
  deleteDialog.classList.remove('hidden');
  deleteConfirmInput.focus();
});

deleteConfirmInput.addEventListener('input', () => {
  deleteConfirm.disabled = deleteConfirmInput.value.trim() !== 'EXCLUIR';
});

deleteCancel.addEventListener('click', closeDeleteDialog);

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !deleteDialog.classList.contains('hidden')) closeDeleteDialog();
});

deleteConfirm.addEventListener('click', async () => {
  if (deleteConfirmInput.value.trim() !== 'EXCLUIR') return;
  deleteConfirm.disabled = true;
  try {
    await api('/api/account', { method: 'DELETE' });
  } catch {
    deleteDialogMessage.textContent = 'Não foi possível excluir a conta agora. Tente novamente.';
    deleteConfirm.disabled = false;
    return;
  }
  deleteDialog.classList.add('hidden');
  deleteConfirmInput.value = '';
  accountArea.classList.add('hidden');
  user = null;
  tasks = [];
  authView.classList.remove('hidden');
  taskView.classList.add('hidden');
  emailInput.value = '';
  passwordInput.value = '';
  authMessage.textContent = 'Conta excluída definitivamente.';
});

adminButton.addEventListener('click', async () => {
  userArea.classList.add('hidden');
  accountArea.classList.add('hidden');
  adminArea.classList.remove('hidden');
  try {
    const [overview, users] = await Promise.all([api('/api/admin/overview'), api('/api/admin/users')]);
    const cards = [
      [overview.users.total, 'usuários'],
      [overview.users.active, 'usuários ativos'],
      [overview.tasks.total, pluralPt(overview.tasks.total, 'tarefa', 'tarefas')],
      [overview.tasks.completed, pluralPt(overview.tasks.completed, 'concluída', 'concluídas')]
    ].map(([value, label]) => {
      const card = document.createElement('div');
      card.className = 'stat-card';
      const number = document.createElement('strong');
      number.textContent = String(value);
      const caption = document.createElement('span');
      caption.textContent = label;
      card.append(number, caption);
      return card;
    });
    $('adminStats').replaceChildren(...cards);
    renderUsers(users.users);
  } catch (error) {
    $('adminStats').replaceChildren();
    $('usersTable').replaceChildren();
    showTaskError(error.message);
  }
});

backToTasks.addEventListener('click', () => {
  adminArea.classList.add('hidden');
  userArea.classList.remove('hidden');
});

function renderUsers(users) {
  if (!document.getElementById('tempPw')) {
    const input = document.createElement('input');
    input.type = 'password';
    input.id = 'tempPw';
    input.autocomplete = 'new-password';
    input.placeholder = 'Senha temporária (opcional, 16+ caracteres)';
    input.setAttribute('aria-label', 'Senha temporária definida pelo administrador (opcional)');
    $('usersTable').closest('table').before(input);
  }
  $('usersTable').replaceChildren();
  users.forEach(item => {
    const tr = document.createElement('tr');
    const isSelf = user && String(item.id) === String(user.id);
    for (const value of [item.name, item.email, item.role === 'ADMIN' ? 'Administrador' : 'Usuário', item.active ? 'Ativo' : 'Inativo']) {
      tr.insertCell().textContent = String(value ?? '');
    }
    const actions = tr.insertCell();
    if (isSelf) {
      actions.textContent = 'Você';
    } else {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'secondary user-toggle';
      toggle.dataset.id = String(item.id);
      toggle.dataset.active = String(item.active);
      toggle.textContent = item.active ? 'Desativar' : 'Ativar';
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'secondary user-reset';
      reset.dataset.id = String(item.id);
      reset.textContent = 'Redefinir senha';
      actions.append(toggle, document.createTextNode(' '), reset);
    }
    $('usersTable').appendChild(tr);
  });
  document.querySelectorAll('.user-toggle').forEach(button => button.addEventListener('click', async () => {
    try {
      await api(`/api/admin/users/${button.dataset.id}`, { method: 'PATCH', body: JSON.stringify({ active: button.dataset.active !== 'true' }) });
      adminButton.click();
    } catch (error) {
      showTaskError(error.message);
    }
  }));
  document.querySelectorAll('.user-reset').forEach(button => button.addEventListener('click', async () => {
    if (!confirm('Gerar uma nova senha temporária para esta conta? As sessões atuais dela serão encerradas.')) return;
    try {
      const pw = document.getElementById('tempPw');
      const typed = pw && pw.value ? pw.value : undefined;
      const result = await api(`/api/admin/users/${button.dataset.id}/reset-password`, { method: 'POST', body: JSON.stringify(typed === undefined ? {} : { temporary_password: typed }) });
      if (pw) pw.value = '';
      if (result.temporary_password) showTempPassword(result.user.email, result.temporary_password);
      else showNotice(`Senha temporária definida para ${result.user.email}. Troca obrigatória no primeiro acesso.`);
    } catch (error) {
      showTaskError(error.message);
    }
  }));
}

function showNotice(text) {
  let box = document.getElementById('tempPasswordNotice');
  if (!box) {
    box = document.createElement('p');
    box.id = 'tempPasswordNotice';
    box.setAttribute('role', 'status');
    $('usersTable').closest('table').before(box);
  }
  box.textContent = text;
  setTimeout(() => { box.textContent = ''; }, 60000);
}

function showTempPassword(email, password) {
  showNotice(`Senha temporária de ${email}: ${password}. Aparece só agora e some em 60 segundos. A pessoa precisa trocá-la no primeiro acesso.`);
}

restoreSession();

// Mostrar/ocultar senha: envolve cada campo de senha dos formulários de acesso
// com um botão-olho. Só visual - o input original mantém id, validação e
// autocomplete, e nada muda no envio.
document.querySelectorAll('.auth-form input[type="password"]').forEach((pwInput) => {
  const field = document.createElement('div');
  field.className = 'pw-field';
  pwInput.parentNode.insertBefore(field, pwInput);
  field.appendChild(pwInput);
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'pw-toggle';
  toggle.setAttribute('aria-label', 'Mostrar senha');
  toggle.setAttribute('aria-pressed', 'false');
  toggle.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/><line class="pw-eye-off" x1="4" y1="20" x2="20" y2="4"/></svg>';
  toggle.addEventListener('click', () => {
    const showing = pwInput.type === 'text';
    pwInput.type = showing ? 'password' : 'text';
    toggle.setAttribute('aria-label', showing ? 'Mostrar senha' : 'Ocultar senha');
    toggle.setAttribute('aria-pressed', String(!showing));
    pwInput.focus();
  });
  field.appendChild(toggle);
});
