<?php
namespace Mini\Util;

use Mini\Models\User;

final class Str
{
    public static function shout(string $s): string
    {
        return strtoupper($s);
    }
}
