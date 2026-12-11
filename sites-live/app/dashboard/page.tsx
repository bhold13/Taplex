import { requireTapLexUser } from "@/app/user-auth";
import BusinessHub from "@/components/customer/business-hub";
import { getBusinessDashboard } from "@/lib/business-dashboard";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await requireTapLexUser("/dashboard");
  return <BusinessHub name={user.fullName ?? user.displayName} stats={await getBusinessDashboard(user.email)} />;
}
