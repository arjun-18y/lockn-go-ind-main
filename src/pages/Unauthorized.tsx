import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";

export default function Unauthorized() {
  return <main className="container mx-auto flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 text-center">
    <h1 className="text-3xl font-bold">Access denied</h1>
    <p className="text-muted-foreground">Your account does not have permission to open this page.</p>
    <Link to="/"><Button>Return home</Button></Link>
  </main>;
}
