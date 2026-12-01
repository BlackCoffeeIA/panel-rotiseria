import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { apiHandler } from "@/lib/auth/api";
import { getQr } from "@/lib/repositories/chats";

/** QR para vincular WhatsApp como imagen PNG (data URL). Solo ADMIN; nunca se cachea ni se loguea. */
export const GET = apiHandler({ permission: "whatsapp:connect" }, async () => {
  const { qr, updatedAt } = await getQr();
  if (!qr) return NextResponse.json({ dataUrl: null, updatedAt: null });
  const dataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 300, errorCorrectionLevel: "M" });
  return NextResponse.json({ dataUrl, updatedAt });
});
