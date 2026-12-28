export interface SensorIncident { id: string; rule: string; severity: string; at: string; what: string; hits: number; analysis: string }
export interface SensorEvent { seq: number; at: string; what: string; status: number | null }

export interface SensorStatus {
  /** Whether this app can start and stop the sensor, or only read it. */
  controllable: boolean;
  running: boolean; starting: boolean; error: string;
  target: string; logs: string;
  /** Blue looks at new events by itself, which uses the model. */
  review: boolean;
  total: number; incidents: SensorIncident[]; events: SensorEvent[];
}
