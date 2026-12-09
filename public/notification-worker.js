self.addEventListener('notificationclick', (event) => {
  const { tag, data } = event.notification;
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clients) => {
      const client = clients.find((item) => item.url === data?.url) ?? clients[0];
      if (!client) return self.clients.openWindow('/');
      for (const item of clients) item.postMessage({ type: 'nod:notification-click', tag });
      await client.focus();
    }),
  );
});
