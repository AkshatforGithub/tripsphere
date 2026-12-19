import { destinations } from "@/lib/catalog";
import { route } from "@/lib/http";

export const GET = route(async () => ({ destinations: await destinations() }));
