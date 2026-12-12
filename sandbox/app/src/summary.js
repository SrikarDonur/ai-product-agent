// Shared shape for a collections total.
export function summarize(payments) {
  return {
    totalPaise: payments.reduce((sum, payment) => sum + payment.amountPaise, 0),
    paymentIds: payments.map(payment => payment.id)
  };
}
