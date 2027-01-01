if (location.pathname === '/login' || location.pathname === '/onboarding') {
  location.replace('/console.html' + (location.pathname === '/onboarding' ? '?mode=create' : ''));
} else if (location.pathname === '/' || location.pathname === '/index.html') {
  import('./studio/Landing');
} else {
  location.replace('/console.html');
}
