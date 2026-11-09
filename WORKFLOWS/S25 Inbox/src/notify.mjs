import { classifyDeliveryPlane, s11ReceiptEstablishesAenAuthority, s11ReceiptEstablishesSemanticOutcome } from './delivery.mjs';

export function landPlan(capsule, dest = {}) {
  const plane = classifyDeliveryPlane(dest);
  if (plane === 'air') {
    return {
      tool: 'agng-sector11',
      command: 'agng-sector11',
      fallback: null,
      transport: 'sector11_dual_host_mirror',
      destination: 'air',
      title: capsule.performative,
      subtitle: capsule.source_message_id,
      body: capsule.instruction,
      isAck: false,
      isProcess: false,
      isSymphonyDone: false,
      isDispatch: Boolean(capsule.dispatchable),
      establishesAenAuthority: s11ReceiptEstablishesAenAuthority(),
      establishesSemanticOutcome: s11ReceiptEstablishesSemanticOutcome()
    };
  }
  return {
    tool: 'dev-notify',
    fallback: 'allowlisted-dev-send',
    transport: 'host_local_notify',
    destination: 'mini',
    title: capsule.performative,
    subtitle: capsule.source_message_id,
    body: capsule.instruction,
    isAck: false,
    isProcess: false,
    isSymphonyDone: false,
    isDispatch: Boolean(capsule.dispatchable),
    establishesAenAuthority: false
  };
}

export function frontierBulletin({ ts, lane, watermark, instruction, linkTypes }) {
  return `- ${ts} ${lane} ${watermark} ${instruction} ${linkTypes}`;
}
