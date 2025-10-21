import makeWASocket, { 
  DisconnectReason, 
  useMultiFileAuthState,
  WASocket,
  makeCacheableSignalKeyStore
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import QRCode from "qrcode";
import { storage } from "./storage";
import { handleIncomingMessage } from "./gemini-assistant";
import pino from 'pino';

const logger = pino({ level: 'silent' });

let whatsappClient: WASocket | null = null;
let isInitializing = false;

export async function initializeWhatsApp(): Promise<void> {
  if (whatsappClient || isInitializing) {
    return;
  }

  isInitializing = true;

  try {
    const { state, saveCreds } = await useMultiFileAuthState('.wwebjs_auth/baileys_auth');

    whatsappClient = makeWASocket({
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger),
      },
      logger,
      printQRInTerminal: false,
      browser: ['NeoBiz AI Chat', 'Chrome', '1.0.0'],
    });

    whatsappClient.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        console.log('QR Code received');
        try {
          const qrDataUrl = await QRCode.toDataURL(qr);
          await storage.updateWhatsappSession({
            status: "qr_ready",
            qrCode: qrDataUrl,
          });
        } catch (error) {
          console.error("Error generating QR code:", error);
        }
      }

      if (connection === 'close') {
        const shouldReconnect = (lastDisconnect?.error as Boom)?.output?.statusCode !== DisconnectReason.loggedOut;
        console.log('Connection closed:', lastDisconnect?.error, 'Reconnecting:', shouldReconnect);
        
        await storage.updateWhatsappSession({
          status: "disconnected",
          qrCode: null,
        });

        whatsappClient = null;
        isInitializing = false;

        if (shouldReconnect) {
          setTimeout(() => initializeWhatsApp(), 3000);
        }
      } else if (connection === 'open') {
        console.log('WhatsApp connection opened!');
        await storage.updateWhatsappSession({
          status: "connected",
          qrCode: null,
          lastConnected: new Date(),
        });
      } else if (connection === 'connecting') {
        console.log('WhatsApp connecting...');
        await storage.updateWhatsappSession({
          status: "connecting",
        });
      }
    });

    whatsappClient.ev.on('creds.update', saveCreds);

    whatsappClient.ev.on('messages.upsert', async (m) => {
      try {
        const config = await storage.getBusinessConfig();
        if (!config?.aiEnabled) {
          return;
        }

        for (const message of m.messages) {
          if (message.key.fromMe || !message.message) continue;

          const messageText = message.message.conversation 
            || message.message.extendedTextMessage?.text 
            || '';

          if (!messageText) continue;

          const customerPhone = message.key.remoteJid?.replace('@s.whatsapp.net', '') || '';
          const customerName = message.pushName || customerPhone;

          const response = await handleIncomingMessage(
            messageText,
            customerPhone,
            customerName
          );

          if (response && whatsappClient) {
            await whatsappClient.sendMessage(message.key.remoteJid!, {
              text: response
            });
          }
        }
      } catch (error) {
        console.error("Error handling message:", error);
      }
    });

    await storage.saveWhatsappSession({
      sessionId: "neobiz-session-" + Date.now(),
      status: "connecting",
      qrCode: null,
    });

    isInitializing = false;
  } catch (error) {
    console.error("Error initializing WhatsApp:", error);
    isInitializing = false;
    whatsappClient = null;
    await storage.updateWhatsappSession({
      status: "disconnected",
    });
  }
}

export async function disconnectWhatsApp(): Promise<void> {
  if (whatsappClient) {
    await whatsappClient.logout();
    whatsappClient = null;
    await storage.updateWhatsappSession({
      status: "disconnected",
      qrCode: null,
    });
  }
}

export function getWhatsAppClient(): WASocket | null {
  return whatsappClient;
}
