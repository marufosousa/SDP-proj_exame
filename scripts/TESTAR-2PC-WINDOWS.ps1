# Prova 2PC real entre Africa e America, com ambas as bases ON.
# Cria uma transferencia de teste de pequeno montante e confirma os dois COMMIT.
param([string]$Base='https://localhost:8443')
$ErrorActionPreference='Stop'
Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
function Api([string]$Method,[string]$Path,[object]$Body=$null,[string]$Token='') {
  $a=@('-k','-sS','--fail-with-body','--max-time','90','-X',$Method,"${Base}/api${Path}",'-H','Content-Type: application/json')
  if($Token){$a+=@('-H',"Authorization: Bearer $Token")}
  if($Method -eq 'POST'){$a+=@('-H',('Idempotency-Key: '+[guid]::NewGuid().ToString()))}
  $tmp=$null
  try {
    if($null -ne $Body) {
      $tmp=Join-Path $env:TEMP ('meridian-2pc-'+[guid]::NewGuid().ToString()+'.json')
      [System.IO.File]::WriteAllText($tmp,(ConvertTo-Json -InputObject $Body -Depth 12 -Compress),(New-Object System.Text.UTF8Encoding($false)))
      $a+=@('--data-binary',('@'+$tmp))
    }
    $raw=& curl.exe @a
    if($LASTEXITCODE -ne 0){throw "Erro API $Method $Path : $raw"}
    return ($raw | ConvertFrom-Json)
  } finally { if($tmp -and (Test-Path $tmp)){Remove-Item $tmp -Force} }
}
$admin=(Api 'POST' '/auth/login' @{email='admin@globalscale.test';password='Admin123!'}).token
$nodes=Api 'GET' '/admin/nodes' $null $admin
if(!$nodes.nodes.AFRICA.running -or !$nodes.nodes.AMERICA.running){throw 'Liga Africa e America antes de executar 2PC normal'}
[void](Api 'POST' '/admin/replication/sync' @{} $admin)
$accts=Api 'GET' '/accounts' $null $admin
$source=$accts | Where-Object {$_.account_number -eq 'BMR-MZ-0001'} | Select-Object -First 1
$dest=$accts | Where-Object {$_.account_number -eq 'BP-US-ATL-0001'} | Select-Object -First 1
if(!$source -or !$dest){throw 'Contas de demonstração não encontradas'}
$beforeFrom=Api 'GET' "/accounts/$($source.id)/balance" $null $admin
$beforeTo=Api 'GET' "/accounts/$($dest.id)/balance" $null $admin
$tx=Api 'POST' '/transfers' @{from=$source.id;to=$dest.id;amount='1.00';currency='MZN';description='Teste 2PC fisico'} $admin
$record=$null
for($i=0;$i -lt 8;$i++) {
  $items=Api 'GET' '/admin/transfers' $null $admin
  $record=$items | Where-Object {$_.id -eq $tx.id} | Select-Object -First 1
  if($record.status -in @('COMPLETED','REJECTED')){break}
  Start-Sleep -Seconds 2
}
if(!$record){throw 'Vista 2PC vazia: API não apresentou transferência inter-regional'}
if($record.status -ne 'COMPLETED' -or $record.decision -ne 'COMMIT' -or $record.mode -ne '2PC'){
  throw "2PC nao concluido: $($record.status) $($record.decision) $($record.mode) $($record.last_error)"
}
if(!$record.committed_source -or !$record.committed_destination){throw 'COMMIT nos dois participantes não confirmado'}
$afterFrom=Api 'GET' "/accounts/$($source.id)/balance" $null $admin
$afterTo=Api 'GET' "/accounts/$($dest.id)/balance" $null $admin
$debit=[decimal]::Parse($beforeFrom.balance,[cultureinfo]::InvariantCulture)-[decimal]::Parse($afterFrom.balance,[cultureinfo]::InvariantCulture)
$credit=[decimal]::Parse($afterTo.balance,[cultureinfo]::InvariantCulture)-[decimal]::Parse($beforeTo.balance,[cultureinfo]::InvariantCulture)
if($debit -le 0 -or $credit -le 0){throw "Saldos inválidos: débito=$debit crédito=$credit"}
Write-Host "2PC CONFIRMADO: $($tx.id); decisão COMMIT; dois participantes; $($record.attempts) tentativa(s); débito $debit; crédito $credit" -ForegroundColor Green
