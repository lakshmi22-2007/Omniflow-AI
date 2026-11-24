import { EventEmitter } from 'events';

export interface ClinicQueueBroadcastEvent {
  tenantId: string;
  eventType:
    | 'token_issued'
    | 'status_updated'
    | 'called_next'
    | 'doctor_availability_changed'
    | 'queue_bootstrapped'
    | 'self_checkin_arrival'
    | 'self_checkin_acknowledged';
  appointmentId?: string;
  checkinId?: string;
  doctorId?: string;
  tokenNo?: number;
  patientName?: string;
  doctorName?: string;
  status?: string;
  arrivalNote?: string | null;
  timestamp: string;
}

class ClinicRealtimeEventBus {
  private emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(300);
  }

  emitTenantEvent(event: ClinicQueueBroadcastEvent) {
    this.emitter.emit(`tenant:${event.tenantId}`, event);
  }

  subscribeTenant(tenantId: string, listener: (event: ClinicQueueBroadcastEvent) => void): () => void {
    const channel = `tenant:${tenantId}`;
    this.emitter.on(channel, listener);
    return () => {
      this.emitter.off(channel, listener);
    };
  }
}

export const clinicEventBus = new ClinicRealtimeEventBus();
