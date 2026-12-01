// Segmentos de clientes calculados desde sus pedidos. Módulo puro (servidor y UI).

/** "Frecuente": 3 o más pedidos no cancelados. */
export const FREQUENT_CUSTOMER_MIN_ORDERS = 3;

export function isFrequentCustomer(ordersCount: number): boolean {
  return ordersCount >= FREQUENT_CUSTOMER_MIN_ORDERS;
}
