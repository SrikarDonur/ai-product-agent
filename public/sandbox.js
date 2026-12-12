const byId = id => document.getElementById(id);
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const dateInput = byId('report-date');
const paymentCount = count => ` · ${count} ${count === 1 ? 'payment' : 'payments'}`;

function cell(text, className = '') {
  const element = document.createElement('td');
  element.textContent = text;
  element.className = className;
  return element;
}

async function loadReport() {
  const error = byId('error');
  error.hidden = true;
  try {
    const response = await fetch(`/api/sandbox/collections?date=${encodeURIComponent(dateInput.value)}`);
    const report = await response.json();
    if (!response.ok) throw new Error(report.error || 'Unable to load report');
    byId('dashboard-total').textContent = currency.format(report.dashboard.totalPaise / 100);
    byId('finance-total').textContent = currency.format(report.finance.totalPaise / 100);
    byId('difference-total').textContent = currency.format((report.dashboard.totalPaise - report.finance.totalPaise) / 100);
    byId('dashboard-count').textContent = paymentCount(report.dashboard.paymentIds.length);
    byId('finance-count').textContent = paymentCount(report.finance.paymentIds.length);
    byId('record-count').textContent = `${report.payments.length} RECORDS`;
    const table = byId('payments');
    table.replaceChildren();
    for (const payment of report.payments) {
      const row = document.createElement('tr');
      const status = cell(payment.status, `status ${payment.status}`);
      row.append(cell(payment.id, 'payment-id'), cell(payment.customer), cell(payment.settledAt ? payment.settledAt.replace('T', ' ').replace('.000Z', ' UTC') : '—'), cell(payment.localDate || '—'), status, cell(currency.format(payment.amountPaise / 100), 'numeric amount-cell'));
      table.append(row);
    }
  } catch (failure) {
    error.textContent = failure.message;
    error.hidden = false;
  }
}

dateInput.addEventListener('change', loadReport);
loadReport();