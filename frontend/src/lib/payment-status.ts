type PaymentStatus = { status: string };

export async function waitForPayment(read: () => Promise<PaymentStatus>) {
  for (let attempt = 0; attempt < 15; attempt++) {
    const payment = await read();
    if (payment.status === 'succeeded') return payment;
    if (payment.status !== 'processing' && payment.status !== 'pending') {
      throw new Error('Payment status is ' + payment.status + '. Check the booking before retrying.');
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error('Waiting for Stripe confirmation. Refresh your booking before trying another payment.');
}
