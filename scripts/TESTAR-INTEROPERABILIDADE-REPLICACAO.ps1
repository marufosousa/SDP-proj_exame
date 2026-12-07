# Demonstração: interoperabilidade Python + moedas diferentes + falha real de Africa.
# Requer Docker Desktop, PowerShell e Banco Meridian inicializado.
param([string]$Base='https://localhost:8443')
$ErrorActionPreference='Stop'
$Root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $Root
$Compose='docker-compose.lab.yml'
function Api([string]$Method,[string]$Path,[object]$Body=$null,[string]$Token='') {
  $args=@('-k','-sS','--fail-with-body','--max-time','35','-X',$Method, "${Base}/api${Path}", '-H','Content-Type: application/json')
  if($Token){$args+=@('-H',"Authorization: Bearer $Token")}
  if($Method -in @('POST','PUT','PATCH')){$args+=@('-H',('Idempotency-Key: '+[guid]::NewGuid().ToString()))}
  $tmp=$null
  try {
    if($null -ne $Body) {
      $tmp=Join-Path $env:TEMP ('meridian-'+[guid]::NewGuid().ToString()+'.json')
      $json=ConvertTo-Json -InputObject $Body -Depth 15 -Compress
      [System.IO.File]::WriteAllText($tmp,$json,(New-Object System.Text.UTF8Encoding($false)))
      $args+=@('--data-binary',("@"+$tmp))
    }
    $out=& curl.exe @args
    if($LASTEXITCODE -ne 0) {throw "HTTP falhou: $Method $Path (curl $LASTEXITCODE). $out"}
    return ($out | ConvertFrom-Json)
  } finally { if($tmp -and (Test-Path $tmp)){Remove-Item $tmp -Force} }
}
Write-Host '1. Aceder como administrador' -ForegroundColor Cyan
$login=Api 'POST' '/auth/login' @{email='admin@globalscale.test';password='Admin123!'}
$jwt=$login.token
if(!$jwt){throw 'Falha de autenticação'}
$accounts=Api 'GET' '/accounts' $null $jwt
$source=$accounts | Where-Object {$_.account_number -eq 'BMR-MZ-0001'} | Select-Object -First 1
$target=$accounts | Where-Object {$_.account_number -eq 'BP-US-ATL-0001'} | Select-Object -First 1
if(!$source -or !$target){throw 'Contas do roteiro não encontradas. Confirmar inicialização do banco.'}
Write-Host "Origem: $($source.account_number) [$($source.currency)] -> Banco parceiro: $($target.account_number) [$($target.currency)]"
$quote=Api 'GET' "/fx/quote?from_account=$($source.id)&to_account=$($target.id)&amount=100.00&currency=MZN" $null $jwt
Write-Host "2. Câmbio: débito $($quote.debit) $($quote.debit_currency) ; crédito $($quote.credit) $($quote.credit_currency)" -ForegroundColor Green
$replica=Api 'GET' '/admin/replication' $null $jwt
$africa=$replica | Where-Object {$_.region -eq 'AFRICA'}
$copies=@($africa.replicas | Where-Object {$_.state -eq 'SYNC_RECORDED' -and $_.node -ne 'AFRICA'})
if($copies.Count -lt 1){throw 'Nenhuma cópia de África confirmada noutro nó. Não prosseguir com o failover.'}
Write-Host ('3. Réplicas de África confirmadas: '+(($copies | ForEach-Object {$_.node}) -join ', ')) -ForegroundColor Green
$partner=Api 'GET' '/admin/interoperability' $null $jwt
if($partner.health.status -ne 'ONLINE'){throw 'Serviço bancário Python indisponível'}
Write-Host '4. Banco parceiro Python ONLINE (HTTPS/JWT/HMAC).' -ForegroundColor Green
Write-Host '5. A parar nó África...' -ForegroundColor Yellow
& docker compose -f $Compose stop africa
if($LASTEXITCODE -ne 0){throw 'Falha ao parar África'}
try {
  $beforeFrom=Api 'GET' "/accounts/$($source.id)/balance" $null $jwt
  $beforeTo=Api 'GET' "/accounts/$($target.id)/balance" $null $jwt
  $transfer=Api 'POST' '/transfers' @{from=$source.id;to=$target.id;amount='100.00';currency='MZN';description='Exame: transferência via Ásia'} $jwt
  Write-Host "6. Transferência com África OFFLINE: $($transfer.status), $($transfer.source_node) -> $($transfer.destination_node)" -ForegroundColor Green
  if($transfer.status -ne 'COMPLETED'){Write-Warning 'Ainda não COMPLETED. Consultar /api/operations/<id> e a fila de recuperação.'}
  else {
    $afterFrom=Api 'GET' "/accounts/$($source.id)/balance" $null $jwt
    $afterTo=Api 'GET' "/accounts/$($target.id)/balance" $null $jwt
    $culture=[System.Globalization.CultureInfo]::InvariantCulture
    $debited=[decimal]::Parse($beforeFrom.balance,$culture)-[decimal]::Parse($afterFrom.balance,$culture)
    $credited=[decimal]::Parse($afterTo.balance,$culture)-[decimal]::Parse($beforeTo.balance,$culture)
    Write-Host "Saldos comprovados: débito $debited $($beforeFrom.currency); crédito $credited $($beforeTo.currency)" -ForegroundColor Green
    if($debited -ne [decimal]::Parse($quote.debit,$culture) -or $credited -ne [decimal]::Parse($quote.credit,$culture)) {
      throw 'ERRO DE CONSISTÊNCIA: débito/crédito não coincidem com o câmbio previsto.'
    }
  }
  $create=Api 'POST' '/accounts' @{owner_email='customer@globalscale.test';holder_name='Cliente Exame';country='MZ';region='AFRICA';currency='MZN';opening_balance='25.00'} $jwt
  Write-Host "7. Nova conta com África OFFLINE: $($create.status); $($create.account_number)" -ForegroundColor Green
  if($create.status -ne 'COMPLETED'){Write-Warning 'A conta ainda está pendente. Consultar a operação.'}
  $partner=Api 'GET' '/admin/interoperability' $null $jwt
  Write-Host "8. Banco parceiro Python: $($partner.receipts.Count) recibos de autorização" -ForegroundColor Green
} finally {
  Write-Host '9. A restaurar nó África...' -ForegroundColor Yellow
  & docker compose -f $Compose start africa
}
Start-Sleep -Seconds 6
$replica=Api 'GET' '/admin/replication' $null $jwt
$replica | ConvertTo-Json -Depth 10
Write-Host '10. Confirmar saldos no painel, os recibos Python e as bases África/Ásia.' -ForegroundColor Cyan
Write-Host 'Não usar docker compose down -v: apaga os volumes.'
