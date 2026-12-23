// FE.1: the shell and its pages load with import() in the app; load them up front here so a test's flush()
// sees them mount in the same few ticks as before
import "../src/ui/shell";
import.meta.glob("../src/pages/*.ts", { eager: true });
