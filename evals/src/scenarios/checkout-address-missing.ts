import { deliveryScenario } from '../world/delivery.ts';

export default deliveryScenario(
  'checkout-address-missing',
  'Ask where to deliver when the checkout address is empty',
  'empty',
);
