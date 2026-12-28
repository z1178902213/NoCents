import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { PaymentDraft } from '../utils/paymentDraft';

export interface PaymentStatus {
  enabled: boolean;
  display: boolean;
  channelBlocked: boolean;
  access: boolean;
  connected: boolean;
  canRebind: boolean;
  last?: { at: number; reason: string };
  drafts: PaymentDraft[];
}

export interface PaymentOpen { id: string; ai: boolean }

interface PaymentBridge {
  status(): Promise<PaymentStatus>;
  setEnabled(options: { enabled: boolean }): Promise<PaymentStatus>;
  openAccess(): Promise<void>;
  openNotifications(): Promise<void>;
  openAppSettings(): Promise<void>;
  reconnect(): Promise<void>;
  catchUp(): Promise<{ added: number }>;
  preview(): Promise<PaymentDraft>;
  sample(): Promise<void>;
  take(): Promise<Partial<PaymentOpen>>;
  finish(options: { id: string }): Promise<void>;
  addListener(name: 'open' | 'changed', handler: () => void): Promise<PluginListenerHandle>;
}

export const payments = registerPlugin<PaymentBridge>('PaymentDrafts');
export const supportsPayments = () => Capacitor.getPlatform() === 'android' && Capacitor.isNativePlatform();
