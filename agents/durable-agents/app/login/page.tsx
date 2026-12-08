import { Suspense } from "react";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/actions";
import { Card, Eyebrow } from "@/components/ui";
import { authSettings } from "@/lib/auth";
import { currentOperator } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await currentOperator()) redirect("/");
  const settings = authSettings();
  return (
    <div className="mx-auto max-w-md pt-6">
      <Eyebrow>Operator console</Eyebrow>
      <h1 className="mt-2 font-serif text-[2rem] leading-tight tracking-tight">Sign in to the refund desk</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-muted">The agent resolves refund tickets on its own. Operators approve large refunds, retry failed runs and can pause every side effect.</p>
      <Card className="mt-6 p-5">
        {settings.password ? (
          <Suspense>
            <LoginForm demoPassword={settings.demo ? settings.password : null} shared={process.env.PUBLIC_DEMO === "1"} />
          </Suspense>
        ) : (
          <p className="text-[14px] leading-relaxed text-muted">Sign-in is not configured. Set OPERATOR_PASSWORD and SESSION_SECRET (at least 32 characters) in the environment and restart.</p>
        )}
      </Card>
    </div>
  );
}
