// Punto 37 del Word: VESO Wallet Familiar para el personal de la empresa.
// Funciona igual que la VESO Wallet (saldo, puntos, recargas) pero con beneficios aparte
// ya escritos, que se muestran antes de solicitarla.

export const WALLET_FAMILIAR_BENEFITS = [
  '10% de descuento en servicios y paquetes de la clínica.',
  'Puntos dobles en cada compra pagada con tu VESO Wallet Familiar.',
  'Prioridad para elegir hora en la agenda de la doctora.',
  'Atención preferencial en recepción, sin fila.',
  'Precio familiar en los planes Essential, Gold y Black.',
  'Puntos de regalo por tu cumpleaños.',
] as const;

// Personal de la empresa VESO (los pacientes y los colaboradores aliados no la tienen).
export const FAMILIAR_WALLET_ROLES = ['superadmin', 'admin', 'gerente', 'empleado'] as const;

export const canHaveFamiliarWallet = (role: string) =>
  (FAMILIAR_WALLET_ROLES as readonly string[]).includes(role);
