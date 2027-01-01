import { getResponder } from '@homebridge/ciao';

export function advertisePhone(name, port, pairing) {
  const responder = getResponder({ disableIpv6: true, excludeIpv6Only: true });
  const service = responder.createService({
    name,
    hostname: name,
    txt: { pairing: pairing ? '1' : '0' },
    type: 'nod-pair',
    protocol: 'tcp',
    port,
    disabledIpv6: true,
  });
  void service.advertise().catch((error) => console.warn('Phone discovery failed:', error.message));
  const stop = () =>
    responder
      .shutdown()
      .catch((error) => console.warn('Phone discovery shutdown failed:', error.message));
  let current = pairing;
  stop.setPairing = (active) => {
    if (current === active) return;
    current = active;
    service.updateTxt({ pairing: active ? '1' : '0' });
  };
  return stop;
}
