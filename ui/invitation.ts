// Keep credentials out of router state and subsequent navigation.
export const invitation = location.hash.slice(1)
if (/\/s\/[^/]+$/.test(location.pathname) && (location.search || location.hash))
  history.replaceState(history.state, '', location.pathname)
