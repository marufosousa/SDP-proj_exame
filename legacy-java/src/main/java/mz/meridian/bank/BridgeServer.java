package mz.meridian.bank;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpsConfigurator;
import com.sun.net.httpserver.HttpsServer;
import com.sun.net.httpserver.HttpExchange;
import globalscale.partner.BankPartner;
import globalscale.partner.BankPartnerHelper;
import globalscale.partner.TransferRequest;
import globalscale.partner.TransferDecision;
import org.omg.CORBA.ORB;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import java.nio.file.Files;
import java.nio.file.Path;
import java.net.InetSocketAddress;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.Map;
import java.util.Properties;
public final class BridgeServer {
 private static final ObjectMapper JSON=new ObjectMapper();
 private BridgeServer() {}
 @SuppressWarnings("unchecked")
 public static void start() throws Exception {
  System.setProperty("org.omg.CORBA.ORBClass","org.jacorb.orb.ORB");
  System.setProperty("org.omg.CORBA.ORBSingletonClass","org.jacorb.orb.ORBSingleton");
  KeyStore ks=KeyStore.getInstance("PKCS12");String password=System.getenv().getOrDefault("KEYSTORE_PASSWORD","changeit");
  try(var in=Files.newInputStream(Path.of(System.getenv().getOrDefault("KEYSTORE_PATH","infra/certs/bridge.p12")))){ks.load(in,password.toCharArray());}
  KeyManagerFactory kmf=KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());kmf.init(ks,password.toCharArray());
  SSLContext ssl=SSLContext.getInstance("TLS");ssl.init(kmf.getKeyManagers(),null,new SecureRandom());
  ORB orb=ORB.init(new String[0],new Properties());
  Path ior=Path.of(System.getenv().getOrDefault("IOR_FILE",".run/BankPartner.ior"));
  HttpsServer https=HttpsServer.create(new InetSocketAddress("127.0.0.1",Integer.parseInt(System.getenv().getOrDefault("BRIDGE_PORT","8090"))),0);
  https.setHttpsConfigurator(new HttpsConfigurator(ssl));
  https.createContext("/health",exchange->answer(exchange,200,Map.of("service","java-corba-bridge","status","ONLINE")));
  https.createContext("/validate-transfer",exchange->{
   if(!"POST".equals(exchange.getRequestMethod())){answer(exchange,405,Map.of("accepted",false));return;}
   try{
    Map<String,Object> data=JSON.readValue(exchange.getRequestBody(),Map.class);
    String iorString=Files.readString(ior).trim();BankPartner remote=BankPartnerHelper.narrow(orb.string_to_object(iorString));
    if(!remote.ping()){answer(exchange,503,Map.of("accepted",false,"reason","CORBA_DOWN"));return;}
    TransferRequest r=new TransferRequest();r.reference=str(data,"reference");r.sourceAccount=str(data,"sourceAccount");r.destinationAccount=str(data,"destinationAccount");r.sourceRegion=str(data,"sourceRegion");r.destinationRegion=str(data,"destinationRegion");r.amount=str(data,"amount");r.currency=str(data,"currency");
    TransferDecision d=remote.validateTransfer(r);
    answer(exchange,d.accepted?200:422,Map.of("accepted",d.accepted,"status",d.status,"reason",d.reason,"partnerReference",d.partnerReference));
   }catch(Exception e){answer(exchange,503,Map.of("accepted",false,"reason","PARTNER_UNAVAILABLE"));}
  });
  https.setExecutor(java.util.concurrent.Executors.newFixedThreadPool(2));https.start();
  System.out.println("HTTPS_CORBA_BRIDGE_READY");
 }
 private static String str(Map<String,Object> body,String key){Object obj=body.get(key);return obj==null?"":String.valueOf(obj);}
 private static void answer(HttpExchange e,int status,Object payload) throws java.io.IOException {
  byte[] data=JSON.writeValueAsBytes(payload);e.getResponseHeaders().set("Content-Type","application/json; charset=utf-8");e.sendResponseHeaders(status,data.length);
  try(var out=e.getResponseBody()){out.write(data);}
 }
}
