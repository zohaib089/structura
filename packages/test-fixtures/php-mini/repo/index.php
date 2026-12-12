<?php
declare(strict_types=1);

require __DIR__ . '/vendor/autoload.php';
require_once 'src/helpers.php';

use Mini\Models\{User, Post as P};
use Mini\Util\Str;
use Monolog\Logger;
use function Mini\Util\slug;

echo Str::shout(slug('hello')) . (new User())->name;
