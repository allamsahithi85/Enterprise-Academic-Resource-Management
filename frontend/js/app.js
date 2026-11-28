
/**
 * Bibliotech Circulation Systems - Application Controller
 * Handles UI interactions, state management, and real-time updates.
 */

let currentUser = null;
let currentBooks = [];
let myRentals = [];
let myFines = [];
let allAdminRentals = [];
let searchDebounceTimer = null;

// ===================================================================
// INITIALIZATION
// ===================================================================

document.addEventListener('DOMContentLoaded', async () => {
  initDropdowns();
  await checkExistingSession();
  await loadCatalog();
  pingAllServices();

  setInterval(pingAllServices, 30000);
});

function initDropdowns() {
  const demoBtn = document.getElementById('demo-dropdown-btn');
  const demoMenu = document.getElementById('demo-dropdown-menu');

  if (demoBtn && demoMenu) {
    demoBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      demoMenu.classList.toggle('show');
    });

    document.addEventListener('click', () => {
      demoMenu.classList.remove('show');
    });
  }
}

// ===================================================================
// AUTHENTICATION & SESSION MANAGEMENT
// ===================================================================

async function checkExistingSession() {
  const token = Api.getToken();
  const user = Api.getUser();

  if (!token || !user) {
    renderGuestUI();
    return;
  }

  try {
    // Verify the saved JWT before restoring the previous session.
    await Api.auth.validateToken();

    currentUser = user;
    renderUserUI(user);
    await loadUserContextData();
  } catch (err) {
    Api.clearSession();
    renderGuestUI();

    if (err.status === 401 || err.status === 403) {
      showToast('Your session has expired. Please sign in again.', 'warning');
    }
  }
}

function renderUserUI(user) {
  document.getElementById('auth-buttons-group')?.classList.add('hidden');
  document.getElementById('user-profile-group')?.classList.remove('hidden');

  const displayName = user.fullName || user.username || 'User';

  const nameElement = document.getElementById('current-user-name');
  const roleElement = document.getElementById('current-user-role');
  const avatarElement = document.getElementById('user-avatar-initial');

  if (nameElement) nameElement.textContent = displayName;
  if (roleElement) roleElement.textContent = user.role || 'STUDENT';
  if (avatarElement) avatarElement.textContent = displayName.charAt(0).toUpperCase();

  const isStaff = user.role === 'ADMIN' || user.role === 'LIBRARIAN';
  const isAdmin = user.role === 'ADMIN';

  // Both ADMIN and LIBRARIAN can access the circulation desk.
  document.getElementById('admin-tab-btn')?.classList.toggle('hidden', !isStaff);

  // Only ADMIN can add books under the current gateway permissions.
  document.getElementById('add-book-btn')?.classList.toggle('hidden', !isAdmin);
}

function renderGuestUI() {
  currentUser = null;

  document.getElementById('auth-buttons-group')?.classList.remove('hidden');
  document.getElementById('user-profile-group')?.classList.add('hidden');
  document.getElementById('admin-tab-btn')?.classList.add('hidden');
  document.getElementById('add-book-btn')?.classList.add('hidden');

  const activeLoans = document.getElementById('active-loans-count');
  const unpaidFines = document.getElementById('unpaid-fines-count');

  if (activeLoans) activeLoans.textContent = '0';
  if (unpaidFines) unpaidFines.textContent = '0';
}

async function quickLogin(username, password) {
  const demoMenu = document.getElementById('demo-dropdown-menu');
  if (demoMenu) demoMenu.classList.remove('show');

  showToast(`Authenticating ${username}...`, 'info');

  try {
    const res = await Api.auth.login(username, password);
    handleAuthSuccess(res);
  } catch (err) {
    showToast(`Authentication failed: ${err.message}`, 'error');
  }
}

async function handleLogin(e) {
  e.preventDefault();

  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;
  const btn = document.getElementById('login-submit-btn');

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Signing in...';

  try {
    const res = await Api.auth.login(username, password);
    handleAuthSuccess(res);
    closeLoginModal();
  } catch (err) {
    showToast(`Login failed: ${err.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-arrow-right-to-bracket"></i> Sign In';
  }
}

async function handleRegister(e) {
  e.preventDefault();

  const username = document.getElementById('reg-username').value.trim();
  const fullName = document.getElementById('reg-fullname').value.trim();
  const email = document.getElementById('reg-email').value.trim();
  const studentId = document.getElementById('reg-studentid').value.trim();
  const password = document.getElementById('reg-password').value;
  const btn = document.getElementById('reg-submit-btn');

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Registering...';

  try {
    // Public registration is always STUDENT.
    // ADMIN and LIBRARIAN accounts must be assigned separately.
    const res = await Api.auth.register({
      username,
      fullName,
      email,
      studentId,
      password,
      role: 'STUDENT'
    });

    handleAuthSuccess(res);
    closeLoginModal();
    showToast('Your student account has been created.', 'success');
  } catch (err) {
    showToast(`Registration failed: ${err.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-user-plus"></i> Create Account';
  }
}

function handleAuthSuccess(res) {
  if (!res || !res.token) {
    showToast('Authentication response did not contain a valid token.', 'error');
    return;
  }

  Api.setToken(res.token);

  const user = {
    id: res.id,
    username: res.username,
    fullName: res.fullName,
    email: res.email,
    studentId: res.studentId,
    role: res.role || 'STUDENT'
  };

  Api.setUser(user);
  currentUser = user;

  renderUserUI(user);
  loadUserContextData();

  showToast(`Welcome, ${user.fullName || user.username}!`, 'success');
}

function logoutUser() {
  Api.clearSession();
  renderGuestUI();

  myRentals = [];
  myFines = [];
  allAdminRentals = [];

  showToast('You have signed out successfully.', 'info');
  switchTab('catalog-tab');
}

async function loadUserContextData() {
  if (!currentUser) return;

  await Promise.allSettled([
    loadMyRentals(),
    loadMyFines()
  ]);

  if (currentUser.role === 'ADMIN' || currentUser.role === 'LIBRARIAN') {
    await loadAdminData();
  }
}

// ===================================================================
// TAB NAVIGATION
// ===================================================================

function switchTab(tabId) {
  document.querySelectorAll('.nav-tab').forEach(tab => {
    tab.classList.toggle('active', tab.getAttribute('data-tab') === tabId);
  });

  document.querySelectorAll('.tab-pane').forEach(pane => {
    pane.classList.toggle('active', pane.id === tabId);
  });

  if (tabId === 'loans-tab' && currentUser) {
    loadMyRentals();
  } else if (tabId === 'fines-tab' && currentUser) {
    loadMyFines();
  } else if (tabId === 'admin-tab' && currentUser &&
      ['ADMIN', 'LIBRARIAN'].includes(currentUser.role)) {
    loadAdminData();
  } else if (tabId === 'architecture-tab') {
    pingAllServices();
  }
}

// ===================================================================
// CATALOG MANAGEMENT
// ===================================================================

async function loadCatalog() {
  try {
    const search = document.getElementById('catalog-search-input')?.value.trim() || '';
    const category = document.getElementById('catalog-category-select')?.value || '';
    const branch = document.getElementById('catalog-branch-select')?.value || '';

    const books = await Api.books.getAll(search, category, branch);

    currentBooks = Array.isArray(books) ? books : [];
    renderCatalogGrid(currentBooks);
    updateCatalogMetrics(currentBooks);
  } catch (err) {
    const container = document.getElementById('books-grid-container');

    if (container) {
      container.innerHTML = `
        <div class="col-span-full text-center p-4 glass-panel text-danger">
          <i class="fa-solid fa-triangle-exclamation fa-2x mb-2"></i>
          <p>Could not connect to the API Gateway or Book Service.</p>
          <small class="text-muted">Ensure all microservices are running.</small>
        </div>
      `;
    }

    const count = document.getElementById('catalog-results-count');
    if (count) count.textContent = '0 books loaded';
  }
}

function renderCatalogGrid(books) {
  const container = document.getElementById('books-grid-container');
  const countLabel = document.getElementById('catalog-results-count');

  if (!container || !countLabel) return;

  if (!books || books.length === 0) {
    container.innerHTML = `
      <div class="text-center p-4 glass-panel" style="grid-column: 1 / -1;">
        <i class="fa-solid fa-book-open-reader fa-2x text-muted mb-2"></i>
        <p class="text-muted">No academic books found matching your filter criteria.</p>
      </div>
    `;

    countLabel.textContent = '0 titles found';
    return;
  }

  countLabel.textContent = `Showing ${books.length} academic title${books.length === 1 ? '' : 's'}`;

  container.innerHTML = books.map(book => {
    const availableCopies = Number(book.availableCopies) || 0;
    const totalCopies = Number(book.totalCopies) || 0;
    const isAvailable = availableCopies > 0;

    return `
      <div class="glass-panel book-card">
        <div>
          <div class="book-card-header">
            <span class="book-category-tag">${escapeHtml(book.category)}</span>
            <span class="book-branch-tag">
              <i class="fa-solid fa-location-dot"></i> ${escapeHtml(book.branch)}
            </span>
          </div>

          <h3 class="book-title">${escapeHtml(book.title)}</h3>
          <div class="book-author">
            <i class="fa-solid fa-pen-nib mr-1"></i> ${escapeHtml(book.author)}
          </div>
        </div>

        <div>
          <div class="book-meta-row">
            <span class="book-isbn">ISBN: ${escapeHtml(book.isbn)}</span>
            <span class="stock-indicator ${isAvailable ? 'in-stock' : 'out-of-stock'}">
              <i class="fa-solid ${isAvailable ? 'fa-check' : 'fa-xmark'}"></i>
              ${isAvailable
                ? `${availableCopies} of ${totalCopies} Available`
                : 'All Copies Currently Checked Out'}
            </span>
          </div>

          <div class="book-card-actions">
            <button class="btn btn-primary btn-sm btn-block borrow-book-btn"
                    data-book-id="${Number(book.id)}"
                    data-book-title="${escapeHtml(book.title)}"
                    ${!isAvailable ? 'disabled' : ''}>
              <i class="fa-solid fa-hand-holding-hand"></i>
              ${isAvailable ? 'Borrow Book' : 'Out of Stock'}
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');

  container.querySelectorAll('.borrow-book-btn').forEach(button => {
    button.addEventListener('click', () => {
      handleBorrowBook(
        Number(button.dataset.bookId),
        button.dataset.bookTitle
      );
    });
  });
}

function updateCatalogMetrics(books) {
  const totalTitles = books.length;

  const totalCopies = books.reduce(
    (sum, book) => sum + (Number(book.totalCopies) || 0), 0
  );

  const availableCopies = books.reduce(
    (sum, book) => sum + (Number(book.availableCopies) || 0), 0
  );

  const issuedCopies = Math.max(0, totalCopies - availableCopies);

  document.getElementById('metric-total-titles').textContent = totalTitles;
  document.getElementById('metric-available-copies').textContent = availableCopies;
  document.getElementById('metric-issued-copies').textContent = issuedCopies;
}

function debounceSearch() {
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(loadCatalog, 300);
}

function filterCatalog() {
  loadCatalog();
}

function resetFilters() {
  document.getElementById('catalog-search-input').value = '';
  document.getElementById('catalog-category-select').value = '';
  document.getElementById('catalog-branch-select').value = '';
  loadCatalog();
}

// ===================================================================
// BORROWING & CIRCULATION
// ===================================================================

async function handleBorrowBook(bookId, bookTitle) {
  if (!currentUser) {
    showToast('Please sign in to borrow books.', 'warning');
    openLoginModal();
    return;
  }

  showToast(`Requesting loan for "${bookTitle}"...`, 'info');

  try {
    const loan = await Api.rentals.borrow(bookId, 14);

    showToast(
      `Book successfully borrowed! Due on: ${loan?.dueDate || 'See My Loans'}`,
      'success'
    );

    await loadCatalog();
    await loadMyRentals();
  } catch (err) {
    if (err.status === 409) {
      showToast(`Duplicate borrow prohibited: ${err.message}`, 'error');
    } else {
      showToast(`Borrow failed: ${err.message}`, 'error');
    }
  }
}

async function loadMyRentals() {
  if (!currentUser) return;

  try {
    const rentals = await Api.rentals.getMyRentals();
    myRentals = Array.isArray(rentals) ? rentals : [];
    renderRentalsView(myRentals);
  } catch (err) {
    console.error('Failed to load my rentals:', err);
  }
}

function renderRentalsView(rentals) {
  const activeLoans = rentals.filter(
    r => r.status === 'ISSUED' || r.status === 'OVERDUE'
  );

  const returnedLoans = rentals.filter(r => r.status === 'RETURNED');

  document.getElementById('active-loans-count').textContent = activeLoans.length;

  const activeContainer = document.getElementById('active-loans-container');

  if (activeLoans.length === 0) {
    activeContainer.innerHTML = `
      <div class="text-center p-4 glass-panel" style="grid-column: 1 / -1;">
        <i class="fa-solid fa-circle-check fa-2x text-success mb-2"></i>
        <p class="text-muted">You have no active loans. Visit the Book Catalog to borrow books!</p>
      </div>
    `;
  } else {
    activeContainer.innerHTML = activeLoans.map(loan => {
      const isOverdue = loan.status === 'OVERDUE' || loan.overdue;

      return `
        <div class="glass-panel loan-card ${isOverdue ? 'is-overdue' : ''}">
          <div class="loan-card-top">
            <span class="loan-id">Loan #${loan.id}</span>
            <span class="badge ${isOverdue ? 'badge-danger' : 'badge-info'}">
              ${isOverdue ? 'OVERDUE' : 'ACTIVE LOAN'}
            </span>
          </div>

          <h3 class="book-title">${escapeHtml(loan.bookTitle)}</h3>

          <div class="loan-dates-row">
            <div class="date-box">
              <span class="label">Issue Date</span>
              <div class="value">${escapeHtml(loan.issueDate)}</div>
            </div>
            <div class="date-box">
              <span class="label">Due Date</span>
              <div class="value text-${isOverdue ? 'danger' : 'primary'}">
                ${escapeHtml(loan.dueDate)}
              </div>
            </div>
          </div>

          ${isOverdue ? `
            <div class="overdue-alert-ribbon">
              <i class="fa-solid fa-triangle-exclamation"></i>
              <span>Book is overdue! A late penalty may apply.</span>
            </div>
          ` : ''}

          <div class="loan-actions">
            <button class="btn btn-primary btn-sm btn-block"
                    onclick="handleReturnBook(${Number(loan.id)})">
              <i class="fa-solid fa-arrow-turn-down-left"></i> Return Book
            </button>
            <button class="btn btn-outline btn-sm"
                    title="Simulation for project demonstration"
                    onclick="handleSimulateOverdue(${Number(loan.id)})">
              <i class="fa-solid fa-bolt text-warning"></i> Simulate Overdue
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  const tableBody = document.getElementById('returned-history-table-body');

  if (returnedLoans.length === 0) {
    tableBody.innerHTML = `
      <tr><td colspan="7" class="text-center text-muted">No returned history found.</td></tr>
    `;
  } else {
    tableBody.innerHTML = returnedLoans.map(loan => {
      const fineCol = loan.fineId
        ? `<span class="badge badge-danger">Fine #${loan.fineId}</span>`
        : `<span class="badge badge-success">No Penalty</span>`;

      return `
        <tr>
          <td>#${loan.id}</td>
          <td><strong>${escapeHtml(loan.bookTitle)}</strong></td>
          <td>${escapeHtml(loan.issueDate)}</td>
          <td>${escapeHtml(loan.dueDate)}</td>
          <td>${escapeHtml(loan.returnDate || '-')}</td>
          <td><span class="badge badge-success">RETURNED</span></td>
          <td>${fineCol}</td>
        </tr>
      `;
    }).join('');
  }
}

async function handleReturnBook(rentalId) {
  showToast('Processing return and updating inventory...', 'info');

  try {
    const res = await Api.rentals.returnBook(rentalId);

    if (res?.fineId) {
      showToast(
        `Book returned! Late fee: ₹${res.fineAmount} (${res.overdueDays} days overdue).`,
        'warning'
      );
    } else {
      showToast('Book returned successfully!', 'success');
    }

    await loadCatalog();
    await loadMyRentals();
    await loadMyFines();
  } catch (err) {
    showToast(`Return failed: ${err.message}`, 'error');
  }
}

async function handleSimulateOverdue(rentalId) {
  if (!currentUser) return;

  showToast('Simulating an overdue loan...', 'info');

  try {
    await Api.rentals.simulateOverdue(rentalId, 5);
    showToast('Overdue simulation completed.', 'warning');
    await loadMyRentals();
  } catch (err) {
    showToast(`Simulation failed: ${err.message}`, 'error');
  }
}

// ===================================================================
// FINES & PENALTIES
// ===================================================================

async function loadMyFines() {
  if (!currentUser) return;

  try {
    const fines = await Api.fines.getMyFines();
    myFines = Array.isArray(fines) ? fines : [];
    renderFinesView(myFines);
  } catch (err) {
    console.error('Failed to load fines:', err);
  }
}

function renderFinesView(fines) {
  let unpaidTotal = 0;
  let paidTotal = 0;
  let unpaidCount = 0;

  fines.forEach(fine => {
    const amount = Number(fine.amount) || 0;

    if (fine.status === 'UNPAID') {
      unpaidTotal += amount;
      unpaidCount++;
    } else {
      paidTotal += amount;
    }
  });

  document.getElementById('metric-unpaid-fines').textContent = `₹${unpaidTotal.toFixed(2)}`;
  document.getElementById('metric-paid-fines').textContent = `₹${paidTotal.toFixed(2)}`;
  document.getElementById('metric-total-fines-count').textContent = fines.length;
  document.getElementById('unpaid-fines-count').textContent = unpaidCount;

  const tableBody = document.getElementById('fines-table-body');

  if (fines.length === 0) {
    tableBody.innerHTML = `
      <tr><td colspan="9" class="text-center text-muted">No fines on record. All clear!</td></tr>
    `;
    return;
  }

  tableBody.innerHTML = fines.map(fine => {
    const isUnpaid = fine.status === 'UNPAID';
    const amount = Number(fine.amount) || 0;

    const statusBadge = isUnpaid
      ? '<span class="badge badge-danger">UNPAID</span>'
      : '<span class="badge badge-success">PAID</span>';

    const actionBtn = isUnpaid
      ? `<button class="btn btn-success btn-xs" onclick="handlePayFine(${Number(fine.id)})">
           <i class="fa-solid fa-wallet"></i> Pay ₹${amount.toFixed(2)}
         </button>`
      : '<span class="text-muted"><i class="fa-solid fa-check"></i> Settled</span>';

    return `
      <tr>
        <td>#${fine.id}</td>
        <td>Loan #${fine.rentalId}</td>
        <td>${escapeHtml(fine.studentId)}</td>
        <td><strong>${fine.overdueDays} days</strong></td>
        <td>₹${fine.dailyRate || 10}/day</td>
        <td class="text-${isUnpaid ? 'danger' : 'success'}">
          <strong>₹${amount.toFixed(2)}</strong>
        </td>
        <td>${statusBadge}</td>
        <td>${fine.createdAt ? escapeHtml(fine.createdAt.substring(0, 10)) : '-'}</td>
        <td>${actionBtn}</td>
      </tr>
    `;
  }).join('');
}

async function handlePayFine(fineId) {
  showToast(`Processing payment for fine #${fineId}...`, 'info');

  try {
    await Api.fines.pay(fineId);
    showToast(`Fine #${fineId} paid successfully!`, 'success');
    await loadMyFines();
  } catch (err) {
    showToast(`Payment failed: ${err.message}`, 'error');
  }
}

// ===================================================================
// LIBRARIAN & ADMIN OPERATIONS
// ===================================================================

async function loadAdminData() {
  if (!currentUser ||
      !['ADMIN', 'LIBRARIAN'].includes(currentUser.role)) {
    return;
  }

  try {
    allAdminRentals = await Api.rentals.getAll() || [];
    renderAdminRentals(allAdminRentals);

    const overdueRentals = await Api.rentals.getOverdue() || [];
    renderAdminOverdue(overdueRentals);

    const allFines = await Api.fines.getAll() || [];
    renderAdminFines(allFines);
  } catch (err) {
    console.error('Failed to load staff circulation data:', err);
    showToast(`Could not load staff data: ${err.message}`, 'error');
  }
}

function renderAdminOverdue(overdueList) {
  document.getElementById('admin-overdue-count').textContent =
    `${overdueList.length} Overdue`;

  const tbody = document.getElementById('admin-overdue-table-body');

  if (overdueList.length === 0) {
    tbody.innerHTML = `
      <tr><td colspan="6" class="text-center text-muted">No overdue books right now.</td></tr>
    `;
    return;
  }

  tbody.innerHTML = overdueList.map(loan => `
    <tr>
      <td>#${loan.id}</td>
      <td><strong>${escapeHtml(loan.studentId)}</strong></td>
      <td>${escapeHtml(loan.studentUsername)}</td>
      <td>${escapeHtml(loan.bookTitle)}</td>
      <td class="text-danger">${escapeHtml(loan.dueDate)}</td>
      <td><span class="badge badge-danger">Overdue</span></td>
    </tr>
  `).join('');
}

function renderAdminRentals(rentals) {
  const tbody = document.getElementById('admin-all-rentals-table-body');

  if (!rentals || rentals.length === 0) {
    tbody.innerHTML = `
      <tr><td colspan="8" class="text-center text-muted">No circulation records found.</td></tr>
    `;
    return;
  }

  tbody.innerHTML = rentals.map(loan => {
    let statusBadge = `<span class="badge badge-info">${escapeHtml(loan.status)}</span>`;

    if (loan.status === 'OVERDUE') {
      statusBadge = '<span class="badge badge-danger">OVERDUE</span>';
    } else if (loan.status === 'RETURNED') {
      statusBadge = '<span class="badge badge-success">RETURNED</span>';
    }

    return `
      <tr>
        <td>#${loan.id}</td>
        <td>${escapeHtml(loan.studentId)}</td>
        <td>${escapeHtml(loan.studentUsername)}</td>
        <td>${escapeHtml(loan.bookTitle)}</td>
        <td>${escapeHtml(loan.issueDate)}</td>
        <td>${escapeHtml(loan.dueDate)}</td>
        <td>${statusBadge}</td>
        <td>${loan.fineId ? `#${loan.fineId}` : '-'}</td>
      </tr>
    `;
  }).join('');
}

function filterAdminRentals(filter) {
  document.querySelectorAll('.admin-card .btn-group button')
    .forEach(button => button.classList.remove('active'));

  if (window.event?.target) {
    window.event.target.classList.add('active');
  }

  if (filter === 'ALL') {
    renderAdminRentals(allAdminRentals);
  } else {
    renderAdminRentals(allAdminRentals.filter(r => r.status === filter));
  }
}

function renderAdminFines(fines) {
  const tbody = document.getElementById('admin-all-fines-table-body');

  if (!fines || fines.length === 0) {
    tbody.innerHTML = `
      <tr><td colspan="8" class="text-center text-muted">No fine records found.</td></tr>
    `;
    return;
  }

  tbody.innerHTML = fines.map(fine => {
    const isUnpaid = fine.status === 'UNPAID';
    const amount = Number(fine.amount) || 0;

    const statusBadge = isUnpaid
      ? '<span class="badge badge-danger">UNPAID</span>'
      : '<span class="badge badge-success">PAID</span>';

    return `
      <tr>
        <td>#${fine.id}</td>
        <td>${escapeHtml(fine.studentId)} (${escapeHtml(fine.studentUsername)})</td>
        <td>Loan #${fine.rentalId}</td>
        <td>${fine.overdueDays} days</td>
        <td>₹${amount.toFixed(2)}</td>
        <td>${statusBadge}</td>
        <td>${fine.createdAt ? escapeHtml(fine.createdAt.substring(0, 16).replace('T', ' ')) : '-'}</td>
        <td>${fine.paidAt ? escapeHtml(fine.paidAt.substring(0, 16).replace('T', ' ')) : '-'}</td>
      </tr>
    `;
  }).join('');
}

async function handleAddBook(e) {
  e.preventDefault();

  if (!currentUser || currentUser.role !== 'ADMIN') {
    showToast('Only an ADMIN can add books.', 'error');
    return;
  }

  const title = document.getElementById('book-title').value.trim();
  const author = document.getElementById('book-author').value.trim();
  const isbn = document.getElementById('book-isbn').value.trim();
  const category = document.getElementById('book-category').value.trim();
  const totalCopies = parseInt(document.getElementById('book-copies').value, 10);
  const branch = document.getElementById('book-branch').value;
  const btn = document.getElementById('save-book-btn');

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Saving...';

  try {
    await Api.books.createBook({
      title,
      author,
      isbn,
      category,
      totalCopies,
      branch
    });

    closeAddBookModal();
    showToast(`Book "${title}" added to ${branch}!`, 'success');

    document.getElementById('add-book-form')?.reset();
    await loadCatalog();
  } catch (err) {
    showToast(`Failed to add book: ${err.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save Book to Inventory';
  }
}

// ===================================================================
// MICROSERVICES TOPOLOGY PING ENGINE
// ===================================================================

async function pingAllServices() {
  const isGatewayUp = await Api.system.checkGateway();

  updateServiceCard('gateway', isGatewayUp);
  updateHeaderIndicator('gateway-indicator', isGatewayUp);

  const services = [
    { id: 'eureka', port: 8761 },
    { id: 'auth', port: 8081 },
    { id: 'book', port: 8082 },
    { id: 'rental', port: 8083 },
    { id: 'fine', port: 8084 }
  ];

  for (const service of services) {
    const isUp = await Api.system.checkServiceDirect(service.port);

    updateServiceCard(service.id, isUp);

    if (service.id === 'eureka') {
      updateHeaderIndicator('eureka-indicator', isUp);
    }
  }
}

function updateServiceCard(id, isUp) {
  const el = document.getElementById(`ping-${id}`);
  if (!el) return;

  if (isUp) {
    el.className = 'status-indicator online';
    el.innerHTML = '<i class="fa-solid fa-circle-check"></i> Online & Healthy';
  } else {
    el.className = 'status-indicator offline';
    el.innerHTML = '<i class="fa-solid fa-circle-xmark"></i> Offline / Unreachable';
  }
}

function updateHeaderIndicator(id, isUp) {
  const el = document.getElementById(id);
  if (!el) return;

  el.className = `status-pill ${isUp ? 'online' : 'offline'}`;
}

// ===================================================================
// MODAL & TOAST UTILITIES
// ===================================================================

function openLoginModal() {
  document.getElementById('login-modal').classList.remove('hidden');
}

function closeLoginModal() {
  document.getElementById('login-modal').classList.add('hidden');
}

function toggleAuthMode() {
  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');
  const modalTitle = document.getElementById('auth-modal-title');

  if (loginForm.classList.contains('hidden')) {
    loginForm.classList.remove('hidden');
    registerForm.classList.add('hidden');

    modalTitle.innerHTML =
      '<i class="fa-solid fa-right-to-bracket text-primary mr-1"></i> Sign In to Bibliotech';
  } else {
    loginForm.classList.add('hidden');
    registerForm.classList.remove('hidden');

    modalTitle.innerHTML =
      '<i class="fa-solid fa-user-plus text-primary mr-1"></i> Student Registration';
  }
}

function openAddBookModal() {
  if (!currentUser || currentUser.role !== 'ADMIN') {
    showToast('Only an ADMIN can add books.', 'error');
    return;
  }

  document.getElementById('add-book-modal').classList.remove('hidden');
}

function closeAddBookModal() {
  document.getElementById('add-book-modal').classList.add('hidden');
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;

  let icon = 'fa-circle-info';
  let title = 'Information';

  if (type === 'success') {
    icon = 'fa-circle-check';
    title = 'Success';
  } else if (type === 'error') {
    icon = 'fa-circle-exclamation';
    title = 'Notice';
  } else if (type === 'warning') {
    icon = 'fa-triangle-exclamation';
    title = 'Attention';
  }

  toast.innerHTML = `
    <div class="toast-icon"><i class="fa-solid ${icon}"></i></div>
    <div class="toast-message">
      <strong>${title}</strong>
      <p>${escapeHtml(message)}</p>
    </div>
  `;

  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(40px)';
    toast.style.transition = 'all 0.3s ease';

    setTimeout(() => toast.remove(), 300);
  }, 4500);
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';

  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
