import { redirect } from "next/navigation";
import { getAuthenticatedUser } from "@/app/utils/auth";
import { getDefaultRouteByRole } from "@/app/utils/defaultRouteByRole";
import { TICKET_ROLES } from "@/app/utils/ticketAccess";

export default async function TicketLayout({ children }) {
  const user = await getAuthenticatedUser();
  if (!user) redirect("/login");
  if (!TICKET_ROLES.includes(Number(user.role_id))) redirect(getDefaultRouteByRole(user.role_id));
  return children;
}
