package mz.meridian.bank;
import globalscale.partner.BankPartnerPOA;
import globalscale.partner.BankPartner;
import globalscale.partner.BankPartnerHelper;
import globalscale.partner.TransferRequest;
import globalscale.partner.TransferDecision;
import org.omg.CORBA.ORB;
import org.omg.PortableServer.POA;
import org.omg.PortableServer.POAHelper;
import java.nio.file.Files;
import java.nio.file.Path;
import java.math.BigDecimal;
import java.util.Properties;
public final class PartnerServer {
 private PartnerServer() {}
 public static void start() throws Exception {
  System.setProperty("org.omg.CORBA.ORBClass","org.jacorb.orb.ORB");
  System.setProperty("org.omg.CORBA.ORBSingletonClass","org.jacorb.orb.ORBSingleton");
  Properties props=new Properties();props.setProperty("OAIAddr",System.getenv().getOrDefault("CORBA_HOST","127.0.0.1"));
  props.setProperty("OAPort",System.getenv().getOrDefault("CORBA_PORT","40000"));
  ORB orb=ORB.init(new String[0],props);
  POA poa=POAHelper.narrow(orb.resolve_initial_references("RootPOA"));poa.the_POAManager().activate();
  BankPartnerPOA servant=new BankPartnerPOA(){
   public boolean ping(){return true;}
   public TransferDecision validateTransfer(TransferRequest r){
    TransferDecision d=new TransferDecision();d.accepted=false;d.status="REJECTED";d.reason="Pedido inválido";d.partnerReference="";
    try{
     if(r==null||r.reference==null||r.sourceAccount==null||r.destinationAccount==null||r.amount==null||r.currency==null) return d;
     if(r.sourceAccount.equals(r.destinationAccount)||new BigDecimal(r.amount).signum()<=0)return d;
     d.accepted=true;d.status="ACCEPTED";d.reason="Validação CORBA";d.partnerReference="CORBA-"+r.reference;return d;
    }catch(Exception ignored){return d;}
   }
  };
  BankPartner object=BankPartnerHelper.narrow(poa.servant_to_reference(servant));
  Path p=Path.of(System.getenv().getOrDefault("IOR_FILE",".run/BankPartner.ior"));
  if(p.getParent()!=null)Files.createDirectories(p.getParent());Files.writeString(p,orb.object_to_string(object));
  System.out.println("CORBA_READY "+p.toAbsolutePath());orb.run();
 }
}
