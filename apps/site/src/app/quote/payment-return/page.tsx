import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Payment verification | Stonegate",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default function QuotePaymentReturnPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-sand-100 px-4 py-12 text-primary-900 dark:bg-primary-900 dark:text-neutral-50">
      <section
        className="w-full max-w-xl rounded-2xl border border-neutral-200 bg-neutral-50 p-6 shadow-xl shadow-primary-900/5 dark:border-primary-700 dark:bg-primary-800 sm:p-8"
        aria-labelledby="payment-return-title"
      >
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary-700 dark:text-primary-200">
          Secure checkout complete
        </p>
        <h1
          id="payment-return-title"
          className="mt-2 text-3xl font-semibold tracking-tight"
        >
          We’re verifying your deposit
        </h1>
        <p className="mt-4 text-base leading-7 text-neutral-700 dark:text-neutral-200">
          Your proposal updates only after Stonegate verifies the payment with
          Square. Return to the original proposal page to see the confirmed
          payment and scheduling status. This checkout return by itself does not
          confirm an appointment.
        </p>
        <div
          className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
          role="status"
        >
          Keep the original proposal link private. If its status has not updated
          after a few minutes, contact the Stonegate team and keep your Square
          receipt available.
        </div>
      </section>
    </main>
  );
}
