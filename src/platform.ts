/** iPadOS reports itself as a Mac, so touch support tells it apart. Everything else gets Material. */
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
export const platform = apple ? 'ios' : 'android'
