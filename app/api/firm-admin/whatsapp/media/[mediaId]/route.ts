import { type NextRequest } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { fetchFirmMedia } from "@/lib/services/firmWhatsApp.service";

const getHandler = async (_request: NextRequest, _token: unknown, { params }: { params: { mediaId: string } }) => fetchFirmMedia(params.mediaId);

export const GET = withAuth(getHandler, ["firmAdmin"]);
