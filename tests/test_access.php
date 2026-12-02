<?php

// Run in a local PHP CLI. No FreePBX installation, database, or AMI is used.
interface BMO {}

class ampuser
{
    public $_lastactivity;
    private $sections;

    public function __construct(array $sections, $activity)
    {
        $this->sections = $sections;
        $this->_lastactivity = $activity;
    }

    public function checkSection($section)
    {
        return in_array($section, $this->sections, true);
    }
}

class FreePBX
{
    public static $calllive;
    public static function Calllive() { return self::$calllive; }
}

require __DIR__ . '/../calllive/Calllive.class.php';

$services = (object) [
    'Config' => new class {
        public function get($key) { return $key === 'SESSION_TIMEOUT' ? 120 : null; }
    },
    'Modules' => new class {
        public $enabled = true;
        public function checkStatus($module) { return $module === 'calllive' && $this->enabled; }
    },
    'Ajax' => new class {
        public $headers = [];
        public function addHeader($key, $value) { $this->headers[$key] = $value; }
        public function ajaxError($status, $message) { throw new RuntimeException($message, $status); }
    },
];
$module = FreePBX::$calllive = new \FreePBX\modules\Calllive($services);

function expectValue($expected, $actual, $scenario)
{
    if ($expected !== $actual) {
        throw new RuntimeException($scenario . ': got ' . var_export($actual, true));
    }
}

if (($argv[1] ?? '') === '--render') {
    define('FREEPBX_IS_AUTH', true);
    session_save_path(sys_get_temp_dir());
    session_start();
    $role = $argv[2] ?? 'operator';
    $_SESSION['AMP_user'] = new ampuser($role === 'admin' ? ['calllive', '*'] : ['calllive'], time());
    $_SESSION['calllive_csrf'] = 'fixture-token';
    require __DIR__ . '/../calllive/page.calllive.php';
    session_destroy();
    exit;
}

$_SERVER['REQUEST_METHOD'] = 'GET';
$settings = [];
$reads = ['snapshot', 'history', 'call', 'statistics', 'diagnostics', 'extension', 'trunk'];
foreach ([null, new ampuser([], time()), new ampuser(['calllive'], time() - 180)] as $denied) {
    $_SESSION = ['AMP_user' => $denied];
    foreach ($reads as $command) {
        expectValue(false, $module->ajaxRequest($command, $settings), 'Unauthorised read of ' . $command);
    }
}

$_SESSION = ['AMP_user' => new ampuser(['calllive'], time()), 'calllive_csrf' => 'fixture-token'];
foreach ($reads as $command) {
    expectValue(true, $module->ajaxRequest($command, $settings), 'Operator read of ' . $command);
}
expectValue('', $module->csrfToken(), 'No token for the operator');
$_SERVER['REQUEST_METHOD'] = 'POST';
$_POST = ['csrf' => 'fixture-token'];
expectValue(false, $module->ajaxRequest('settings', $settings), 'Operator settings denied');
expectValue(false, $module->ajaxRequest('snapshot', $settings), 'Read via POST denied');

$_SESSION['AMP_user'] = new ampuser(['calllive', '*'], time());
foreach ([[], ['csrf' => ['fixture-token']], ['csrf' => 'incorrect']] as $invalid) {
    $_POST = $invalid;
    expectValue(false, $module->ajaxRequest('settings', $settings), 'Settings requires a valid CSRF token');
}
$_POST = ['csrf' => 'fixture-token'];
expectValue(true, $module->ajaxRequest('settings', $settings), 'Administrator settings POST');
$_SERVER['REQUEST_METHOD'] = 'GET';
expectValue(false, $module->ajaxRequest('settings', $settings), 'Settings via GET denied');
expectValue(false, $module->ajaxRequest('unknown', $settings), 'Unknown command denied');
foreach (['extension' => 'two words', 'trunk' => 'abc', 'call' => '20260230-000000000000000000000001'] as $command => $id) {
    $_GET = ['command' => $command, 'id' => $id];
    expectValue(['state' => 'missing'], $module->ajaxHandler(), 'Invalid ID in ' . $command);
}
expectValue('no-store, private', $services->Ajax->headers['Cache-Control'], 'Confidential responses are not cached');
$services->Modules->enabled = false;
expectValue(false, $module->ajaxRequest('snapshot', $settings), 'Disabled module denies reads');
try {
    $module->ajaxHandler();
    throw new RuntimeException('Unexpected read');
} catch (RuntimeException $error) {
    expectValue(403, $error->getCode(), 'The handler rechecks access');
}
echo "CallLive access and CSRF checks passed.\n";
