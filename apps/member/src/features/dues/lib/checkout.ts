/** Leaves the app for the payment provider's hosted page (a seam so tests can watch it). */
export const checkoutNavigation = {
  go(url: string) {
    window.location.assign(url);
  },
};
