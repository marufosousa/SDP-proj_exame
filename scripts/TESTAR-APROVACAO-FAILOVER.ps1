# Teste real do percurso Cliente -> ADMIN -> transferencia inter-regional
# com AFRICA desligada. Não elimina bases de dados nem volumes.
param([string]$Base='https://localhost:8443')
$ErrorActionPreference='Stop'
Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
function Api([string]$Method,[string]$Path,[object]$Body=$null,[string]$Token='') {
  $args=@('-k','-sS','--fail-with-body','--max-time','90','-X',$Method,"${Base}/api${Path}",'-H','Content-Type: application/json')
  if($Token){$args+=@('-H',"Authorization: Bearer $Token")}
  if($Method -in @('POST','PUT','PATCH')){$args+=@('-H',('Idempotency-Key: '+[guid]::NewGuid().ToString()))}
  $tmp=$null
  try {
    if($null -ne $Body){
      $tmp=Join-Path $env:TEMP ('meridian-'+[guid]::NewGuid().ToString()+'.json')
      [System.IO.File]::WriteAllText($tmp,(ConvertTo-Json -InputObject $Body -Depth 15 -Compress),(New-Object System.Text.UTF8Encoding($false)))
      $args+=@('--data-binary',('@'+$tmp))
    }
    $response=& curl.exe @args
    if($LASTEXITCODE -ne 0){throw "Falha na API $Method $Path : $response"}
    return ($response | ConvertFrom-Json)
  } finally {if($tmp -and (Test-Path $tmp)){Remove-Item $tmp -Force}}
}
$admin=(Api 'POST' '/auth/login' @{email='admin@globalscale.test';password='Admin123!'}).token
$customer=(Api 'POST' '/auth/login' @{email='customer@globalscale.test';password='Customer123!'}).token
if(!$admin -or !$customer){throw 'Credenciais de laboratorio invalidas'}
$nodes=Api 'GET' '/admin/nodes' $null $admin
if(!$nodes.enabled){throw 'Controlador de nos Docker nao disponivel'}
if($nodes.nodes.AFRICA.running -eq $false){
  Write-Host 'Africa estava desligada. A iniciar para sincronizar a copia antes do teste.' -ForegroundColor Yellow
  [void](Api 'POST' '/admin/nodes/AFRICA/power' @{running=$true} $admin)
  Start-Sleep -Seconds 6
}
# Forcar copia fresca em outros nos antes da falha.
[void](Api 'POST' '/admin/replication/sync' @{} $admin)
$mine=Api 'GET' '/accounts' $null $customer
$from=$mine | Where-Object {$_.account_number -eq 'BMR-MZ-0001'} | Select-Object -First 1
$recipients=Api 'GET' '/transfer/recipients' $null $customer
$to=$recipients | Where-Object {$_.account_number -eq 'BP-US-ATL-0001'} | Select-Object -First 1
if(!$from -or !$to){throw 'Contas iniciais de demonstracao nao encontradas'}
Write-Host 'A parar apenas Africa pelo painel de controlo seguro...' -ForegroundColor Yellow
[void](Api 'POST' '/admin/nodes/AFRICA/power' @{running=$false} $admin)
try {
  $nodes=Api 'GET' '/admin/nodes' $null $admin
  if($nodes.nodes.AFRICA.running -ne $false){throw 'AFRICA nao ficou OFFLINE'}
  $alive=@('EUROPE','AMERICA','ASIA') | Where-Object {$key=$_; $nodes.nodes.$key.running -eq $true}
  if($alive.Count -lt 1){throw 'Falha: nenhum no alternativo ONLINE'}
  Write-Host ('Confirmado: so Africa OFFLINE; nos disponiveis: '+($alive -join ', ')) -ForegroundColor Green
  $beforeFrom=Api 'GET' "/accounts/$($from.id)/balance" $null $customer
  $beforeTo=Api 'GET' "/accounts/$($to.id)/balance" $null $admin
  $request=Api 'POST' '/requests' @{kind='TRANSFER';payload=@{from=$from.id;to=$to.id;amount='5.00';currency='MZN';description='Teste Cliente/Admin Africa offline'}} $customer
  if($request.status -ne 'PENDING_APPROVAL'){throw "Deveria aguardar aprovacao mas retornou $($request.status)"}
  Write-Host 'Cliente submeteu: PENDING_APPROVAL (correcto)' -ForegroundColor Green
  $decision=Api 'POST' "/requests/$($request.id)/decision" @{decision='APPROVE';note='Teste de exame'} $admin
  if($decision.status -ne 'APPROVED'){throw "Aprovacao falhou: $($decision.status)"}
  Write-Host ('Aprovacao aceite; operacao: '+$decision.operation_id+'; estado: '+$decision.execution_status) -ForegroundColor Green
  $final=$decision.execution_status
  for($i=0;$i -lt 12 -and $final -ne 'COMPLETED';$i++){
    Start-Sleep -Seconds 3
    $requests=Api 'GET' '/requests' $null $customer
    $row=$requests | Where-Object {$_.id -eq $request.id} | Select-Object -First 1
    $final=$row.execution_status
    if($i -eq 3 -and $final -in @('PENDING','FAILOVER_PROCESSING')) {
      $retry=Api 'POST' "/admin/transfers/$($decision.operation_id)/retry" @{} $admin
      $final=$retry.status
      if($retry.last_error){Write-Host ('Ultimo erro: '+$retry.last_error) -ForegroundColor Yellow}
    }
  }
  if($final -ne 'COMPLETED'){throw "Operacao nao concluiu com Africa desligada: $final. Consultar logs api1/api2"}
  $afterFrom=Api 'GET' "/accounts/$($from.id)/balance" $null $customer
  $afterTo=Api 'GET' "/accounts/$($to.id)/balance" $null $admin
  $culture=[System.Globalization.CultureInfo]::InvariantCulture
  $debit=[decimal]::Parse($beforeFrom.balance,$culture)-[decimal]::Parse($afterFrom.balance,$culture)
  $credit=[decimal]::Parse($afterTo.balance,$culture)-[decimal]::Parse($beforeTo.balance,$culture)
  if($debit -le 0 -or $credit -le 0){throw "Saldo inconsistente: debito=$debit credito=$credit"}
  $all=Api 'GET' '/admin/transfers' $null $admin
  $item=$all | Where-Object {$_.id -eq $decision.operation_id} | Select-Object -First 1
  if(!$item){throw 'A transferência inter-regional não apareceu no painel 2PC/failover'}
  if($item.decision -ne 'FAILOVER_COMMIT' -or $item.mode -ne 'FAILOVER_ATOMICO'){
    throw "Modo ou decisao incoerentes: $($item.mode), $($item.decision)"
  }
  if($item.attempts -gt 5){throw "Excesso de tentativas: $($item.attempts). Erro: $($item.last_error)"}
  Write-Host "SUCESSO: Africa OFFLINE; transferencia COMPLETED; debito $debit $($from.currency); credito $credit $($to.currency); tentativas $($item.attempts)" -ForegroundColor Green
} finally {
  Write-Host 'A restaurar apenas Africa...' -ForegroundColor Cyan
  [void](Api 'POST' '/admin/nodes/AFRICA/power' @{running=$true} $admin)
}
Write-Host 'Consultar painel de replicacao para verificar o regresso da regiao.' -ForegroundColor Cyan
