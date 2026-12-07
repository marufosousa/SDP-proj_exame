package mz.meridian.bank;
public final class Main {
 private Main() {}
 public static void main(String[] args) throws Exception {
  if(args.length==0||"server".equalsIgnoreCase(args[0])){PartnerServer.start();return;}
  if("bridge".equalsIgnoreCase(args[0])){BridgeServer.start();return;}
  throw new IllegalArgumentException("Use: server | bridge");
 }
}
